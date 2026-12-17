// Package files donne accès au disque du Deck en protégeant les réglages de DeckDrop.
package files

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"golang.org/x/sys/unix"

	"deckdrop/internal/vfs"
)

type Files struct {
	Home      string
	private   string
	protected []string
}

func New(home, privateDir string) (*Files, error) {
	home, err := filepath.EvalSymlinks(home)
	if err != nil {
		return nil, err
	}
	private, err := filepath.EvalSymlinks(privateDir)
	if err != nil {
		return nil, err
	}
	f := &Files{Home: home, private: private, protected: []string{"/", home, private}}
	for _, p := range []string{"homebrew", "homebrew/plugins", "homebrew/settings", ".local", ".local/share", ".steam", ".steam/steam", ".local/share/Steam", ".local/share/Steam/steamapps"} {
		f.protected = append(f.protected, filepath.Join(home, p))
	}
	return f, nil
}

// SteamRoot renvoie le dossier d'installation de Steam, s'il existe.
func (f *Files) SteamRoot() string {
	for _, p := range []string{".local/share/Steam", ".steam/steam"} {
		if real, err := f.ResolveDir(filepath.Join(f.Home, p)); err == nil {
			return real
		}
	}
	return ""
}

// Resolve suit les liens symboliques et refuse le dossier privé de DeckDrop.
func (f *Files) Resolve(path string) (string, error) {
	path, err := vfs.Clean(path)
	if err != nil {
		return "", err
	}
	real, err := filepath.EvalSymlinks(path)
	if err != nil {
		return "", err
	}
	if vfs.Within(real, f.private) {
		return "", vfs.ErrReserved
	}
	return real, nil
}

// Private indique si un chemin est celui des réglages de DeckDrop, ou dedans.
func (f *Files) Private(path string) bool { return vfs.Within(path, f.private) }

func (f *Files) ResolveDir(path string) (string, error) {
	real, err := f.Resolve(path)
	if err != nil {
		return "", err
	}
	info, err := os.Stat(real)
	if err != nil {
		return "", err
	}
	if !info.IsDir() {
		return "", vfs.ErrNotDir
	}
	return real, nil
}

// Locate résout le dossier parent mais garde le dernier élément tel quel : agir
// sur un lien symbolique doit toucher le lien, jamais sa cible.
func (f *Files) Locate(path string) (string, error) {
	path, err := vfs.Clean(path)
	if err != nil {
		return "", err
	}
	if path == "/" {
		return "/", nil
	}
	parent, err := f.Resolve(filepath.Dir(path))
	if err != nil {
		return "", err
	}
	full := filepath.Join(parent, filepath.Base(path))
	if vfs.Within(full, f.private) {
		return "", vfs.ErrReserved
	}
	return full, nil
}

// Movable refuse les dossiers dont la disparition casserait le Deck ou le plugin.
func (f *Files) Movable(path string) (string, error) {
	full, err := f.Locate(path)
	if err != nil {
		return "", err
	}
	for _, p := range f.protected {
		if vfs.Within(p, full) {
			return "", vfs.ErrProtected
		}
	}
	return full, nil
}

func (f *Files) newName(path string) (string, error) {
	full, err := f.Locate(path)
	if err != nil {
		return "", err
	}
	return full, vfs.CheckName(filepath.Base(full))
}

func (f *Files) List(_ context.Context, path string) ([]vfs.Entry, error) {
	dir, err := f.ResolveDir(path)
	if err != nil {
		return nil, err
	}
	items, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	out := make([]vfs.Entry, 0, len(items))
	for _, item := range items {
		full := filepath.Join(dir, item.Name())
		if full == f.private || strings.HasPrefix(item.Name(), vfs.PartialPrefix) {
			continue
		}
		if info, err := item.Info(); err == nil { // sinon, supprimé entre-temps
			out = append(out, describe(full, info))
		}
	}
	vfs.Sort(out)
	return out, nil
}

func (f *Files) Stat(_ context.Context, path string) (vfs.Entry, error) {
	full, err := f.Locate(path)
	if err != nil {
		return vfs.Entry{}, err
	}
	info, err := os.Lstat(full)
	if err != nil {
		return vfs.Entry{}, err
	}
	return describe(full, info), nil
}

func describe(full string, info fs.FileInfo) vfs.Entry {
	e := vfs.Entry{Name: filepath.Base(full), Path: full, Link: info.Mode()&fs.ModeSymlink != 0}
	if e.Link {
		if target, err := os.Stat(full); err == nil {
			info = target
		} else {
			e.Broken = true
		}
	}
	e.Dir, e.Modified, e.Mode = info.IsDir(), info.ModTime(), info.Mode().Perm().String()
	if info.Mode().IsRegular() {
		e.Size = info.Size()
	}
	return e
}

// OpenFile ouvre un fichier ordinaire. Les périphériques et tubes sont refusés :
// leur lecture pourrait ne jamais se terminer.
func (f *Files) OpenFile(path string) (*os.File, fs.FileInfo, error) {
	real, err := f.Resolve(path)
	if err != nil {
		return nil, nil, err
	}
	file, err := os.OpenFile(real, os.O_RDONLY|syscall.O_NONBLOCK, 0)
	if err != nil {
		return nil, nil, err
	}
	info, err := file.Stat()
	if err == nil && !info.Mode().IsRegular() {
		err = vfs.ErrUnsupported
	}
	if err != nil {
		file.Close()
		return nil, nil, err
	}
	return file, info, nil
}

func (f *Files) Open(_ context.Context, path string, offset int64) (io.ReadCloser, error) {
	file, _, err := f.OpenFile(path)
	if err != nil {
		return nil, err
	}
	if _, err := file.Seek(offset, io.SeekStart); err != nil {
		file.Close()
		return nil, err
	}
	return file, nil
}

func (f *Files) Create(_ context.Context, path string, r io.Reader, size int64, modified time.Time, replace bool) error {
	target, err := f.newName(path)
	if err != nil {
		return err
	}
	old, err := os.Lstat(target)
	switch {
	case err == nil && !replace:
		return fs.ErrExist
	case err == nil && !old.Mode().IsRegular():
		return vfs.ErrUnsupported
	}
	name, flags := rand.Text(), os.O_EXCL
	if n, ok := r.(vfs.Named); ok {
		name, flags = n.Partial(), syscall.O_NOFOLLOW
	}
	partial := filepath.Join(filepath.Dir(target), vfs.PartialPrefix+name)
	out, err := os.OpenFile(partial, os.O_CREATE|os.O_WRONLY|flags, 0o600)
	if err != nil {
		return err
	}
	keep := false
	defer func() {
		if !keep {
			os.Remove(partial)
		}
	}()
	n, err := fill(out, r)
	if err == nil && size >= 0 && n != size {
		err = io.ErrUnexpectedEOF
	}
	if closeErr := out.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		_, resumable := r.(vfs.Resumable)
		keep = resumable && errors.Is(err, vfs.ErrLost) // un nouvel essai repartira de là
		return err
	}
	mode := fs.FileMode(0o644)
	if old != nil {
		mode = old.Mode().Perm()
	}
	Finalize(partial, mode, modified)
	if replace {
		return os.Rename(partial, target)
	}
	return MoveNew(partial, target)
}

const savePeriod = 10 * time.Second

// fill écrit r dans out, à la suite de ce qu'un essai précédent a laissé. Les gros
// fichiers sont écrits pour de bon au fil de l'eau : après un arrêt, même brutal, la
// copie repart de la dernière position garantie.
func fill(out *os.File, r io.Reader) (int64, error) {
	source, ok := r.(vfs.Resumable)
	var at int64
	if ok {
		if info, err := out.Stat(); err == nil && info.Mode().IsRegular() && info.Size() >= source.Start() {
			at = source.Start()
		}
	}
	if err := out.Truncate(at); err != nil {
		return 0, err
	}
	if _, err := out.Seek(at, io.SeekStart); err != nil {
		return 0, err
	}
	if !ok {
		return io.Copy(out, r)
	}
	if at > 0 {
		source.Rewind(at)
	}
	var saving sync.WaitGroup
	defer saving.Wait()
	var busy atomic.Bool
	last := time.Now()
	buffer := make([]byte, 256<<10)
	for {
		n, err := source.Read(buffer)
		if n > 0 {
			if _, err := out.Write(buffer[:n]); err != nil {
				return at, err
			}
			at += int64(n)
		}
		if err == io.EOF {
			return at, nil
		}
		if err != nil {
			saving.Wait()
			if errors.Is(err, vfs.ErrLost) && out.Sync() == nil {
				source.Saved(at)
			}
			return at, err
		}
		if time.Since(last) > savePeriod && busy.CompareAndSwap(false, true) {
			last = time.Now()
			written := at
			saving.Go(func() {
				defer busy.Store(false)
				if out.Sync() == nil {
					source.Saved(written)
				}
			})
		}
	}
}

// Finalize applique droits et date. Sans effet sur exFAT ou NTFS, ce qui n'est pas bloquant.
func Finalize(path string, mode fs.FileMode, modified time.Time) {
	_ = os.Chmod(path, mode)
	if !modified.IsZero() {
		_ = os.Chtimes(path, modified, modified)
	}
}

// MoveNew déplace un fichier sans jamais écraser. Le lien physique rend l'opération
// atomique ; les volumes qui ne le gèrent pas passent par une vérification préalable.
func MoveNew(from, to string) error {
	err := os.Link(from, to)
	if err == nil {
		return os.Remove(from)
	}
	if errors.Is(err, fs.ErrExist) {
		return fs.ErrExist
	}
	if _, statErr := os.Lstat(to); statErr == nil {
		return fs.ErrExist
	}
	return os.Rename(from, to)
}

func (f *Files) Mkdir(_ context.Context, path string) error {
	full, err := f.newName(path)
	if err != nil {
		return err
	}
	return os.Mkdir(full, 0o755)
}

func (f *Files) Rename(_ context.Context, from, to string) error {
	source, err := f.Movable(from)
	if err != nil {
		return err
	}
	target, err := f.newName(to)
	if err != nil {
		return err
	}
	info, err := os.Lstat(source)
	if err != nil {
		return err
	}
	if old, err := os.Lstat(target); err == nil {
		// Changer seulement la casse désigne le même fichier sur une carte exFAT.
		if !os.SameFile(old, info) || source == target {
			return fs.ErrExist
		}
	}
	return os.Rename(source, target)
}

func (f *Files) DeleteFile(_ context.Context, path string) error {
	full, err := f.Movable(path)
	if err != nil {
		return err
	}
	return syscall.Unlink(full)
}

func (f *Files) Rmdir(_ context.Context, path string) error {
	full, err := f.Movable(path)
	if err != nil {
		return err
	}
	return syscall.Rmdir(full)
}

func (f *Files) Readlink(path string) (string, error) {
	full, err := f.Locate(path)
	if err != nil {
		return "", err
	}
	return os.Readlink(full)
}

func (f *Files) Symlink(target, path string) error {
	full, err := f.newName(path)
	if err != nil {
		return err
	}
	return os.Symlink(target, full)
}

// Executable recopie le droit d'exécution, sans quoi un jeu copié ne se lance plus.
func (f *Files) Executable(from, to string) {
	source, err := f.Resolve(from)
	if err != nil {
		return
	}
	target, err := f.Locate(to)
	if err != nil {
		return
	}
	a, err := os.Stat(source)
	b, err2 := os.Lstat(target)
	if err == nil && err2 == nil && b.Mode().IsRegular() {
		_ = os.Chmod(target, b.Mode().Perm()|a.Mode().Perm()&0o111)
	}
}

// MakeExecutable rend un fichier extrait lançable, comme dans son archive.
func (f *Files) MakeExecutable(p string) {
	target, err := f.Locate(p)
	if err != nil {
		return
	}
	if info, err := os.Lstat(target); err == nil && info.Mode().IsRegular() {
		_ = os.Chmod(target, info.Mode().Perm()|0o111)
	}
}

// Room renvoie l'espace libre du volume qui contient dir.
func (f *Files) Room(dir string) (uint64, error) {
	real, err := f.Resolve(dir)
	if err != nil {
		return 0, err
	}
	free, _, err := Space(real)
	return free, err
}

// Same indique si un élément et un dossier sont sur le même volume.
func (f *Files) Same(path, dir string) bool {
	a, err := os.Lstat(path)
	b, err2 := os.Stat(dir)
	return err == nil && err2 == nil && a.Sys().(*syscall.Stat_t).Dev == b.Sys().(*syscall.Stat_t).Dev
}

// Weigh additionne la taille des fichiers d'un dossier, sans suivre les liens.
func Weigh(root string) (total int64) {
	_ = filepath.WalkDir(root, func(_ string, d fs.DirEntry, err error) error {
		if err == nil && d.Type().IsRegular() {
			if info, err := d.Info(); err == nil {
				total += info.Size()
			}
		}
		return nil
	})
	return total
}

// Space renvoie l'espace libre et total du volume contenant path.
func Space(path string) (free, total uint64, err error) {
	var st syscall.Statfs_t
	if err := syscall.Statfs(path, &st); err != nil {
		return 0, 0, err
	}
	return st.Bavail * uint64(st.Bsize), st.Blocks * uint64(st.Bsize), nil
}

// Kind nomme le système de fichiers : une limite d'exFAT explique bien des échecs.
func Kind(path string) string {
	var st syscall.Statfs_t
	if syscall.Statfs(path, &st) != nil {
		return "inconnu"
	}
	if name, ok := map[int64]string{unix.EXT4_SUPER_MAGIC: "ext4", unix.BTRFS_SUPER_MAGIC: "btrfs", unix.EXFAT_SUPER_MAGIC: "exFAT", unix.MSDOS_SUPER_MAGIC: "FAT", unix.F2FS_SUPER_MAGIC: "F2FS", unix.TMPFS_MAGIC: "tmpfs", 0x7366746e: "NTFS", unix.FUSE_SUPER_MAGIC: "FUSE"}[int64(st.Type)]; ok {
		return name
	}
	return fmt.Sprintf("%#x", st.Type)
}

type Place struct {
	ID   string `json:"id"` // traduit par l'interface
	Name string `json:"name,omitempty"`
	Path string `json:"path"`
}

// Places liste les emplacements utiles qui existent réellement.
func (f *Files) Places() []Place {
	steam := f.SteamRoot()
	if apps, err := f.ResolveDir(filepath.Join(steam, "steamapps")); steam != "" && err == nil {
		steam = apps // là où sont les jeux, plutôt que les fichiers de Steam lui-même
	}
	candidates := []Place{
		{ID: "home", Path: f.Home},
		{ID: "downloads", Path: filepath.Join(f.Home, "Downloads")},
		{ID: "desktop", Path: filepath.Join(f.Home, "Desktop")},
		{ID: "steam", Path: steam},
		{ID: "emulation", Path: filepath.Join(f.Home, "Emulation")},
	}
	for _, m := range f.Volumes() {
		candidates = append(candidates, Place{ID: "volume", Name: filepath.Base(m), Path: m})
	}
	candidates = append(candidates, Place{ID: "root", Path: "/"})

	out, seen := []Place{}, map[string]bool{}
	for _, c := range candidates {
		real, err := f.ResolveDir(c.Path)
		if err != nil || seen[real] {
			continue
		}
		seen[real] = true
		c.Path = real
		out = append(out, c)
	}
	return out
}

// Volumes liste les cartes SD et clés USB, que SteamOS monte dans /run/media,
// parfois sous le nom d'utilisateur. Le dossier d'une carte retirée peut rester en
// place : seul un vrai volume monté compte.
func (f *Files) Volumes() []string {
	user := filepath.Join(mediaRoot, filepath.Base(f.Home))
	mounts, _ := filepath.Glob(mediaRoot + "/*")
	nested, _ := filepath.Glob(user + "/*")
	out := []string{}
	for _, m := range append(nested, mounts...) {
		if m != user && mounted(m) {
			out = append(out, m)
		}
	}
	return out
}

var (
	mediaRoot = "/run/media"
	mounted   = func(path string) bool {
		var volume, parent syscall.Stat_t
		return syscall.Stat(path, &volume) == nil && syscall.Stat(mediaRoot, &parent) == nil && volume.Dev != parent.Dev
	}
)

// Flush attend que tout soit vraiment écrit sur le volume de path : une carte peut
// être retirée juste après la fin d'une copie.
func (f *Files) Flush(path string) error {
	dir, err := os.Open(path)
	if err != nil {
		return err
	}
	defer dir.Close()
	return unix.Syncfs(int(dir.Fd()))
}
