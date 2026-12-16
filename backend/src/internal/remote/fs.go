package remote

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	iofs "io/fs"
	"path"
	"strconv"
	"strings"
	"time"

	_ "github.com/rclone/rclone/backend/ftp"
	_ "github.com/rclone/rclone/backend/s3"
	_ "github.com/rclone/rclone/backend/sftp"
	_ "github.com/rclone/rclone/backend/smb"
	_ "github.com/rclone/rclone/backend/webdav"
	"github.com/rclone/rclone/fs"
	"github.com/rclone/rclone/fs/config/configmap"
	"github.com/rclone/rclone/fs/config/obscure"

	"deckdrop/internal/vfs"
)

func init() {
	ci := fs.GetConfig(context.Background())
	ci.ConnectTimeout = fs.Duration(15 * time.Second)
	ci.Timeout = fs.Duration(time.Minute)
	ci.LowLevelRetries = 3
	ci.LogLevel = fs.LogLevelError
}

// FS adapte une connexion rclone à l'interface commune.
type FS struct {
	fs       fs.Fs
	Type     string
	Parallel int // fichiers transférés en même temps
	tail     tail
}

func connect(c Config) (*FS, error) {
	options, root := configmap.Simple{}, ""
	set := func(key, value string) {
		if value != "" {
			options[key] = value
		}
	}
	password := ""
	if c.Password != "" {
		p, err := obscure.Obscure(c.Password)
		if err != nil {
			return nil, err
		}
		password = p
	}
	port := ""
	if c.Port > 0 {
		port = strconv.Itoa(c.Port)
	}
	parallel := 4
	switch c.Type {
	case "sftp":
		if c.HostKey == "" {
			return nil, ErrInvalid // jamais de connexion à un serveur non vérifié
		}
		root = "/"
		set("host", c.Host)
		set("port", port)
		set("user", c.User)
		set("host_keys", c.HostKey)
		algorithm, _, _ := strings.Cut(c.HostKey, " ")
		if algorithm == "ssh-rsa" {
			algorithm = "rsa-sha2-512 rsa-sha2-256"
		}
		set("host_key_algorithms", algorithm)
		set("shell_type", "none") // aucune commande lancée sur le serveur
		set("disable_hashcheck", "true")
		if c.PrivateKey != "" {
			set("key_pem", strings.ReplaceAll(strings.TrimSpace(strings.ReplaceAll(c.PrivateKey, "\r", "")), "\n", `\n`))
			set("key_file_pass", password)
		} else {
			set("pass", password)
		}
	case "ftp":
		set("host", c.Host)
		set("port", port)
		set("user", c.User)
		set("pass", password)
		set("tls", strconv.FormatBool(c.TLS == "implicit"))
		set("explicit_tls", strconv.FormatBool(c.TLS == "explicit"))
		set("no_check_certificate", strconv.FormatBool(c.Insecure))
		parallel = 2 // beaucoup de serveurs FTP limitent les connexions
	case "smb":
		set("host", c.Host)
		set("port", port)
		set("user", c.User)
		set("pass", password)
		set("domain", c.Domain)
	case "webdav":
		set("url", c.URL)
		set("user", c.User)
		set("pass", password)
		set("vendor", "other")
	case "s3":
		set("provider", "AWS")
		if c.URL != "" {
			set("provider", "Other")
			set("endpoint", c.URL)
		}
		set("access_key_id", c.User)
		set("secret_access_key", c.Password)
		set("region", c.Region)
	default:
		return nil, ErrInvalid
	}
	info, err := fs.Find(c.Type)
	if err != nil {
		return nil, err
	}
	name := "connexion-" + c.ID
	f, err := info.NewFs(context.Background(), name, root, fs.ConfigMap(info.Prefix, info.Options, name, options))
	if err != nil {
		return nil, err
	}
	return &FS{fs: f, Type: c.Type, Parallel: parallel, tail: tailFor(c, port, info.Options)}, nil
}

func (f *FS) close() {
	if stop := f.fs.Features().Shutdown; stop != nil {
		go func() { _ = stop(context.Background()) }()
	}
}

func rel(p string) (string, error) {
	p, err := vfs.Clean(p)
	return strings.TrimPrefix(p, "/"), err
}

func translate(err error) error {
	switch {
	case errors.Is(err, fs.ErrorDirNotFound), errors.Is(err, fs.ErrorObjectNotFound):
		return iofs.ErrNotExist
	case errors.Is(err, fs.ErrorDirExists):
		return iofs.ErrExist
	}
	if lost(err) && !errors.Is(err, vfs.ErrLost) {
		return fmt.Errorf("%w : %w", vfs.ErrLost, err)
	}
	return err
}

func entry(e fs.DirEntry) vfs.Entry {
	out := vfs.Entry{Name: path.Base(e.Remote()), Path: "/" + e.Remote(), Modified: e.ModTime(context.Background())}
	if _, ok := e.(fs.Directory); ok {
		out.Dir = true
	} else {
		out.Size = max(0, e.Size())
	}
	return out
}

func (f *FS) List(ctx context.Context, dir string) ([]vfs.Entry, error) {
	ctx = f.hurry(ctx)
	r, err := rel(dir)
	if err != nil {
		return nil, err
	}
	items, err := f.fs.List(ctx, r)
	if err != nil {
		return nil, translate(err)
	}
	out := make([]vfs.Entry, 0, len(items))
	for _, i := range items {
		if e := entry(i); !strings.HasPrefix(e.Name, vfs.PartialPrefix) {
			out = append(out, e)
		}
	}
	vfs.Sort(out)
	return out, nil
}

func (f *FS) Stat(ctx context.Context, p string) (vfs.Entry, error) {
	ctx = f.hurry(ctx)
	r, err := rel(p)
	if err != nil {
		return vfs.Entry{}, err
	}
	if r == "" {
		return vfs.Entry{Name: "/", Path: "/", Dir: true}, nil
	}
	if o, err := f.fs.NewObject(ctx, r); err == nil {
		return entry(o), nil
	} else if !errors.Is(err, fs.ErrorObjectNotFound) && !errors.Is(err, fs.ErrorIsDir) && !errors.Is(err, fs.ErrorNotAFile) {
		return vfs.Entry{}, translate(err)
	}
	items, err := f.fs.List(ctx, parentOf(r))
	if err != nil {
		return vfs.Entry{}, translate(err)
	}
	for _, i := range items {
		if i.Remote() == r {
			return entry(i), nil
		}
	}
	return vfs.Entry{}, iofs.ErrNotExist
}

func parentOf(r string) string {
	if d := path.Dir(r); d != "." {
		return d
	}
	return ""
}

func (f *FS) Open(ctx context.Context, p string, offset int64) (io.ReadCloser, error) {
	ctx = f.hurry(ctx)
	r, err := rel(p)
	if err != nil {
		return nil, err
	}
	o, err := f.fs.NewObject(ctx, r)
	if err != nil {
		return nil, translate(err)
	}
	var options []fs.OpenOption
	if offset > 0 {
		options = append(options, &fs.SeekOption{Offset: offset})
	}
	body, err := o.Open(ctx, options...)
	if err != nil {
		return nil, translate(err)
	}
	return reader{body}, nil
}

// reader traduit les coupures pendant la lecture.
type reader struct{ io.ReadCloser }

func (r reader) Read(b []byte) (int, error) {
	n, err := r.ReadCloser.Read(b)
	if err != nil && err != io.EOF {
		err = translate(err)
	}
	return n, err
}

func (f *FS) Create(ctx context.Context, p string, r io.Reader, size int64, modified time.Time, replace bool) error {
	ctx = f.hurry(ctx)
	target, err := rel(p)
	if err != nil {
		return err
	}
	if err := vfs.CheckName(path.Base(target)); err != nil {
		return err
	}
	old, err := f.Stat(ctx, p)
	exists := err == nil
	switch {
	case exists && !replace:
		return iofs.ErrExist
	case exists && old.Dir:
		return vfs.ErrUnsupported
	case !exists && !errors.Is(err, iofs.ErrNotExist):
		return err
	}
	if modified.IsZero() {
		modified = time.Now()
	}
	move := f.fs.Features().Move
	name := target
	if move != nil { // sur S3, l'écriture est déjà atomique
		id := rand.Text()
		if n, ok := r.(vfs.Named); ok {
			id = n.Partial()
		}
		name = path.Join(parentOf(target), vfs.PartialPrefix+id)
	}
	o, err := f.put(ctx, r, name, size, modified)
	if err == nil && size >= 0 && o.Size() >= 0 && o.Size() != size {
		err = fmt.Errorf("taille différente après l'envoi : %w", io.ErrUnexpectedEOF)
	}
	// Le ménage doit aboutir même après une annulation.
	after, cancel := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
	defer cancel()
	if err != nil {
		_, resumable := r.(vfs.Resumable)
		if name != target && !(resumable && f.tail != nil && lost(err)) { // sinon, un nouvel essai repartira de là
			if left, findErr := f.fs.NewObject(after, name); findErr == nil {
				_ = left.Remove(after)
			}
		}
		return translate(err)
	}
	if move == nil {
		return nil
	}
	patient, _ := r.(vfs.Resumable)
	// L'ancien fichier est mis de côté, et remis en place si le renommage échoue.
	aside := ""
	if exists {
		aside = path.Join(parentOf(target), vfs.PartialPrefix+"ancien-"+rand.Text())
		if err := f.settle(ctx, patient, target, aside, old.Size); err != nil {
			_ = o.Remove(after)
			return translate(err)
		}
	}
	if err := f.settle(ctx, patient, name, target, size); err != nil {
		last, cancel := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
		defer cancel()
		if left, findErr := f.fs.NewObject(last, name); findErr == nil {
			_ = left.Remove(last)
		}
		if aside != "" {
			_ = f.settle(last, nil, aside, target, old.Size)
		}
		return translate(err)
	}
	if aside != "" {
		last, cancel := context.WithTimeout(context.WithoutCancel(ctx), 30*time.Second)
		defer cancel()
		if left, findErr := f.fs.NewObject(last, aside); findErr == nil {
			_ = left.Remove(last)
		}
	}
	return nil
}

// settle renomme un fichier, même si la connexion tombe pendant l'opération : la
// réponse a pu se perdre alors que le serveur avait déjà renommé.
func (f *FS) settle(ctx context.Context, patient vfs.Resumable, from, to string, size int64) error {
	for {
		o, err := f.fs.NewObject(ctx, from)
		if errors.Is(err, fs.ErrorObjectNotFound) {
			if moved, findErr := f.fs.NewObject(ctx, to); findErr == nil && (size < 0 || moved.Size() == size) {
				return nil
			}
		}
		if err == nil {
			_, err = f.fs.Features().Move(ctx, o, to)
		}
		if err == nil {
			return nil
		}
		if patient == nil || !lost(err) {
			return err
		}
		if err := patient.Retry(translate(err)); err != nil {
			return err
		}
	}
}

func (f *FS) Mkdir(ctx context.Context, p string) error {
	ctx = f.hurry(ctx)
	r, err := rel(p)
	if err != nil {
		return err
	}
	if err := vfs.CheckName(path.Base(r)); err != nil {
		return err
	}
	if _, err := f.Stat(ctx, p); err == nil {
		return iofs.ErrExist
	}
	return translate(f.fs.Mkdir(ctx, r))
}

func (f *FS) Rename(ctx context.Context, from, to string) error {
	ctx = f.hurry(ctx)
	a, err := rel(from)
	if err != nil {
		return err
	}
	b, err := rel(to)
	if err != nil {
		return err
	}
	if a == "" {
		return vfs.ErrProtected
	}
	if err := vfs.CheckName(path.Base(b)); err != nil {
		return err
	}
	source, err := f.Stat(ctx, from)
	if err != nil {
		return err
	}
	if _, err := f.Stat(ctx, to); err == nil {
		return iofs.ErrExist
	}
	features := f.fs.Features()
	if source.Dir {
		if features.DirMove == nil {
			return vfs.ErrUnsupported
		}
		return translate(features.DirMove(ctx, f.fs, a, b))
	}
	o, err := f.fs.NewObject(ctx, a)
	if err != nil {
		return translate(err)
	}
	if features.Move != nil {
		_, err = features.Move(ctx, o, b)
		return translate(err)
	}
	if features.Copy == nil {
		return vfs.ErrUnsupported
	}
	if _, err := features.Copy(ctx, o, b); err != nil {
		return translate(err)
	}
	return translate(o.Remove(ctx))
}

func (f *FS) DeleteFile(ctx context.Context, p string) error {
	ctx = f.hurry(ctx)
	r, err := rel(p)
	if err != nil {
		return err
	}
	o, err := f.fs.NewObject(ctx, r)
	if err != nil {
		return translate(err)
	}
	return translate(o.Remove(ctx))
}

func (f *FS) Rmdir(ctx context.Context, p string) error {
	ctx = f.hurry(ctx)
	r, err := rel(p)
	if err != nil {
		return err
	}
	if r == "" {
		return vfs.ErrProtected
	}
	if err := f.fs.Rmdir(ctx, r); err != nil && !(f.Type == "s3" && errors.Is(err, fs.ErrorDirNotFound)) {
		return translate(err)
	}
	return nil
}
