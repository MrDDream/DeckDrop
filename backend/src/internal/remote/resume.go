package remote

import (
	"context"
	"crypto/tls"
	"encoding/base64"
	"errors"
	"io"
	"net"
	"net/textproto"
	"os"
	"strings"
	"syscall"
	"time"

	smb2 "github.com/cloudsoda/go-smb2"
	"github.com/jlaffaye/ftp"
	"github.com/pkg/sftp"
	"github.com/rclone/rclone/fs"
	"github.com/rclone/rclone/fs/fserrors"
	"github.com/rclone/rclone/fs/fshttp"
	"github.com/rclone/rclone/fs/object"
	"github.com/rclone/rclone/lib/encoder"
	"golang.org/x/crypto/ssh"

	"deckdrop/internal/vfs"
)

const (
	// En dessous, tout renvoyer va aussi vite que reprendre.
	resumeFrom = 4 << 20
	// Une liaison muette plus longtemps est considérée comme perdue.
	silence = 40 * time.Second
)

// tail écrit la suite d'un fichier du serveur à partir de offset. rclone sait lire à
// partir d'un endroit précis, mais recommence toujours une écriture de zéro. La
// position renvoyée est celle jusqu'où tout est arrivé, ou -1 s'il faut la demander.
type tail func(ctx context.Context, name string, offset int64, r io.Reader) (int64, error)

func tailFor(c Config, port string, options fs.Options) tail {
	if c.User == "" {
		return nil // accès anonyme : rclone sait choisir le nom attendu
	}
	address := net.JoinHostPort(c.Host, port)
	encode := func(name string) string { return name }
	if o := options.Get("encoding"); o != nil {
		if e, ok := o.Default.(encoder.MultiEncoder); ok {
			encode = e.FromStandardPath
		}
	}
	switch c.Type {
	case "sftp":
		return sftpTail(c, address)
	case "ftp":
		return ftpTail(c, address, encode)
	case "smb":
		return smbTail(c, address, encode)
	}
	return nil // WebDAV et S3 n'ont pas d'écriture à partir d'un endroit précis
}

// hurry raccourcit l'attente devant une liaison muette. WebDAV et S3 gardent le délai
// de rclone : un serveur lent peut mettre longtemps à confirmer un gros fichier.
func (f *FS) hurry(ctx context.Context) context.Context {
	if f.tail == nil {
		return ctx
	}
	return hurry(ctx)
}

// dial est remplacé dans les tests, pour simuler des coupures.
var dial = func(ctx context.Context, address string) (net.Conn, error) {
	return fshttp.NewDialer(hurry(ctx)).DialContext(ctx, "tcp", address)
}

func hurry(ctx context.Context) context.Context {
	ctx, c := fs.AddConfig(ctx)
	c.Timeout, c.ConnectTimeout = fs.Duration(silence), fs.Duration(15*time.Second)
	return ctx
}

// lost reconnaît une coupure, par opposition à un refus du serveur.
func lost(err error) bool {
	var network net.Error
	var reply *textproto.Error
	switch {
	case err == nil, errors.Is(err, context.Canceled):
		return false
	case errors.As(err, &reply):
		return reply.Code == 421 || reply.Code == 425 || reply.Code == 426
	case errors.As(err, &network), errors.Is(err, sftp.ErrSSHFxConnectionLost), errors.Is(err, net.ErrClosed), errors.Is(err, io.ErrUnexpectedEOF), errors.Is(err, io.EOF), errors.Is(err, vfs.ErrLost):
		return true
	}
	for _, code := range []syscall.Errno{syscall.ECONNRESET, syscall.ECONNREFUSED, syscall.ECONNABORTED, syscall.EPIPE, syscall.EHOSTUNREACH, syscall.ENETUNREACH, syscall.ENETDOWN, syscall.ETIMEDOUT} {
		if errors.Is(err, code) {
			return true
		}
	}
	return fserrors.ShouldRetry(err)
}

// put envoie un fichier, en reprenant au même endroit après une coupure si possible.
func (f *FS) put(ctx context.Context, r io.Reader, name string, size int64, modified time.Time) (fs.Object, error) {
	info := object.NewStaticObjectInfo(name, modified, size, true, nil, nil)
	source, ok := r.(vfs.Resumable)
	if f.tail == nil || !ok || size < resumeFrom {
		return f.fs.Put(ctx, r, info)
	}
	var at int64
	// Reste d'un essai d'avant un arrêt de DeckDrop. La marge couvre des blocs arrivés
	// dans le désordre au moment de l'arrêt.
	if o, err := f.fs.NewObject(ctx, name); err == nil && o.Size() <= size && o.Size() > 2*resumeFrom {
		at = o.Size() - 2*resumeFrom
		source.Rewind(at)
	}
	for at < size {
		part := &io.LimitedReader{R: r, N: size - at}
		safe, err := f.tail(ctx, name, at, part)
		sent := size - part.N
		if err == nil && part.N > 0 {
			return nil, io.ErrUnexpectedEOF // la source est plus courte que prévu
		}
		if err == nil {
			break
		}
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if sent == 0 { // serveur inhabituel, ou limité en connexions : méthode ordinaire
			return f.fs.Put(ctx, r, info)
		}
		if !lost(err) {
			if at == 0 || sent > at {
				return nil, err
			}
			safe = 0 // rien n'est passé : ce serveur refuse la reprise
		}
		if err := source.Retry(translate(err)); err != nil {
			return nil, err
		}
		for safe < 0 {
			o, err := f.fs.NewObject(ctx, name)
			switch {
			case err == nil:
				safe = min(sent, o.Size())
			case errors.Is(err, fs.ErrorObjectNotFound):
				safe = 0
			default:
				if err := source.Retry(translate(err)); err != nil {
					return nil, err
				}
			}
		}
		at = safe
		source.Rewind(at)
	}
	if n, _ := r.Read(make([]byte, 1)); n > 0 {
		return nil, io.ErrUnexpectedEOF // la source a grossi pendant la copie
	}
	for {
		o, err := f.fs.NewObject(ctx, name)
		if err == nil {
			_ = o.SetModTime(ctx, modified) // tous les serveurs ne le permettent pas
			return o, nil
		}
		if !lost(err) {
			return nil, err
		}
		if err := source.Retry(translate(err)); err != nil {
			return nil, err
		}
	}
}

func sftpTail(c Config, address string) tail {
	return func(ctx context.Context, name string, offset int64, r io.Reader) (int64, error) {
		algorithm, encoded, _ := strings.Cut(c.HostKey, " ")
		raw, err := base64.StdEncoding.DecodeString(encoded)
		if err != nil {
			return offset, err
		}
		key, err := ssh.ParsePublicKey(raw)
		if err != nil {
			return offset, err
		}
		algorithms := []string{algorithm}
		if algorithm == ssh.KeyAlgoRSA {
			algorithms = []string{ssh.KeyAlgoRSASHA512, ssh.KeyAlgoRSASHA256}
		}
		config := &ssh.ClientConfig{User: c.User, HostKeyCallback: ssh.FixedHostKey(key), HostKeyAlgorithms: algorithms}
		if c.PrivateKey != "" {
			signer, err := ssh.ParsePrivateKey([]byte(c.PrivateKey))
			if errors.As(err, new(*ssh.PassphraseMissingError)) {
				signer, err = ssh.ParsePrivateKeyWithPassphrase([]byte(c.PrivateKey), []byte(c.Password))
			}
			if err != nil {
				return offset, err
			}
			config.Auth = []ssh.AuthMethod{ssh.PublicKeys(signer)}
		} else {
			config.Auth = []ssh.AuthMethod{ssh.Password(c.Password), ssh.KeyboardInteractive(func(_, _ string, questions []string, _ []bool) ([]string, error) {
				answers := make([]string, len(questions))
				for i := range answers {
					answers[i] = c.Password
				}
				return answers, nil
			})}
		}
		conn, err := dial(ctx, address)
		if err != nil {
			return offset, err
		}
		defer conn.Close()
		defer context.AfterFunc(ctx, func() { conn.Close() })()
		session, channels, requests, err := ssh.NewClientConn(conn, address, config)
		if err != nil {
			return offset, err
		}
		client, err := sftp.NewClient(ssh.NewClient(session, channels, requests), sftp.UseConcurrentWrites(true))
		if err != nil {
			return offset, err
		}
		file, err := client.OpenFile("/"+name, flags(offset))
		if err != nil {
			return offset, err
		}
		if _, err := file.Seek(offset, io.SeekStart); err != nil {
			return offset, err
		}
		_, err = file.ReadFrom(r)
		// En cas d'erreur, la position est celle du premier paquet non confirmé.
		safe, _ := file.Seek(0, io.SeekCurrent)
		if closeErr := file.Close(); err == nil {
			err = closeErr
		}
		return safe, err
	}
}

func flags(offset int64) int {
	if offset == 0 {
		return os.O_WRONLY | os.O_CREATE | os.O_TRUNC
	}
	return os.O_WRONLY
}

func ftpTail(c Config, address string, encode func(string) string) tail {
	return func(ctx context.Context, name string, offset int64, r io.Reader) (int64, error) {
		secure := &tls.Config{ServerName: c.Host, InsecureSkipVerify: c.Insecure, ClientSessionCache: tls.NewLRUClientSessionCache(8)}
		control := true
		options := []ftp.DialOption{ftp.DialWithContext(ctx), ftp.DialWithDialFunc(func(_, address string) (net.Conn, error) {
			conn, err := dial(ctx, address)
			if err != nil || c.TLS == "" {
				return conn, err
			}
			if control && c.TLS == "explicit" { // la liaison de commande passe en TLS ensuite
				control = false
				return conn, nil
			}
			return tls.Client(conn, secure), nil
		})}
		switch c.TLS {
		case "explicit":
			options = append(options, ftp.DialWithExplicitTLS(secure))
		case "implicit":
			options = append(options, ftp.DialWithTLS(secure))
		}
		conn, err := ftp.Dial(address, options...)
		if err != nil {
			return offset, err
		}
		defer conn.Quit()
		if err := conn.Login(c.User, c.Password); err != nil {
			return offset, err
		}
		if err := conn.StorFrom(encode("/"+name), r, uint64(offset)); err != nil {
			if reply := (*textproto.Error)(nil); errors.As(err, &reply) && reply.Code == ftp.StatusRequestedFileActionOK {
				return 0, nil // réponse inhabituelle de certains serveurs, mais réussie
			}
			return -1, err
		}
		return 0, nil
	}
}

func smbTail(c Config, address string, encode func(string) string) tail {
	return func(ctx context.Context, name string, offset int64, r io.Reader) (int64, error) {
		share, inside, ok := strings.Cut(name, "/")
		if !ok {
			return offset, vfs.ErrUnsupported
		}
		conn, err := dial(ctx, address)
		if err != nil {
			return offset, err
		}
		defer conn.Close()
		defer context.AfterFunc(ctx, func() { conn.Close() })()
		domain := c.Domain
		if domain == "" {
			domain = "WORKGROUP" // comme rclone
		}
		dialer := &smb2.Dialer{Initiator: &smb2.NTLMInitiator{User: c.User, Password: c.Password, Domain: domain}}
		session, err := dialer.DialConn(ctx, conn, address)
		if err != nil {
			return offset, err
		}
		volume, err := session.Mount(share)
		if err != nil {
			return offset, err
		}
		file, err := volume.OpenFile(strings.ReplaceAll(encode(inside), "/", `\`), flags(offset), 0o644)
		if err != nil {
			return offset, err
		}
		if _, err := file.Seek(offset, io.SeekStart); err != nil {
			return offset, err
		}
		n, err := file.ReadFrom(r) // chaque bloc est confirmé avant le suivant
		if closeErr := file.Close(); err == nil {
			err = closeErr
		}
		return offset + n, err
	}
}
