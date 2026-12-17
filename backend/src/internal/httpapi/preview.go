package httpapi

import (
	"context"
	"errors"
	"io"
	"net/http"
	"path"
	"strings"

	"deckdrop/internal/vfs"
)

// Types montrés dans la page. Tout le reste passe par le téléchargement.
var previews = map[string]string{
	".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
	".avif": "image/avif", ".bmp": "image/bmp", ".ico": "image/x-icon", ".svg": "image/svg+xml",
	".mp3": "audio/mpeg", ".flac": "audio/flac", ".ogg": "audio/ogg", ".oga": "audio/ogg", ".opus": "audio/ogg", ".wav": "audio/wav", ".m4a": "audio/mp4", ".aac": "audio/aac",
	".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/mp4", ".webm": "video/webm", ".mkv": "video/x-matroska", ".ogv": "video/ogg",
}

// preview envoie une image, un son ou une vidéo, par morceaux si le navigateur le demande.
func (a *API) preview(w http.ResponseWriter, r *http.Request) {
	source, p := r.URL.Query().Get("src"), r.URL.Query().Get("path")
	kind := previews[strings.ToLower(path.Ext(p))]
	if kind == "" {
		fail(w, http.StatusUnsupportedMediaType, "no_preview", "pas d'aperçu pour ce type de fichier")
		return
	}
	e, content, ok := a.openContent(w, r, source, p)
	if !ok {
		return
	}
	defer content.Close()
	// Un SVG ouvert seul dans un onglet ne doit pas pouvoir exécuter de script ici.
	w.Header().Set("Content-Security-Policy", "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:")
	w.Header().Set("Content-Type", kind)
	http.ServeContent(w, r, "", e.Modified, a.paced(r, content))
}

// paced applique la limite de vitesse à un contenu dont on peut demander une partie.
func (a *API) paced(r *http.Request, content io.ReadSeeker) io.ReadSeeker {
	return struct {
		io.Reader
		io.Seeker
	}{a.Pace.Reader(r.Context(), content), content}
}

// openContent ouvre un fichier du Deck ou d'un serveur, ou répond lui-même à l'erreur.
func (a *API) openContent(w http.ResponseWriter, r *http.Request, source, p string) (vfs.Entry, io.ReadSeekCloser, bool) {
	f, _, err := a.Source(source)
	if err != nil {
		failSource(w, source, err)
		return vfs.Entry{}, nil, false
	}
	if e, movie, err := a.movie(source, p); err != nil {
		failWith(w, err)
		return e, nil, false
	} else if movie != nil {
		return e, movie.Reader(), true
	}
	e, err := f.Stat(r.Context(), p)
	if err == nil && e.Dir {
		err = vfs.ErrUnsupported
	}
	if err != nil {
		failSource(w, source, err)
		return e, nil, false
	}
	if f != vfs.FS(a.Files) {
		return e, &distant{ctx: r.Context(), fs: f, path: e.Path, size: e.Size}, true
	}
	file, _, err := a.Files.OpenFile(e.Path)
	if err != nil {
		failWith(w, err)
		return e, nil, false
	}
	return e, file, true
}

// distant lit un fichier d'un serveur à la position voulue, en rouvrant au besoin.
type distant struct {
	ctx        context.Context
	fs         vfs.FS
	path       string
	size       int64
	want, real int64
	in         io.ReadCloser
}

func (d *distant) Seek(offset int64, whence int) (int64, error) {
	switch whence {
	case io.SeekCurrent:
		offset += d.want
	case io.SeekEnd:
		offset += d.size
	}
	if offset < 0 {
		return 0, errors.New("position invalide")
	}
	d.want = offset
	return offset, nil
}

func (d *distant) Read(b []byte) (int, error) {
	if d.want >= d.size {
		return 0, io.EOF
	}
	if d.in == nil || d.real != d.want {
		d.Close()
		in, err := d.fs.Open(d.ctx, d.path, d.want)
		if err != nil {
			return 0, err
		}
		d.in, d.real = in, d.want
	}
	n, err := d.in.Read(b)
	d.want += int64(n)
	d.real = d.want
	return n, err
}

func (d *distant) Close() error {
	if d.in != nil {
		d.in.Close()
		d.in = nil
	}
	return nil
}
