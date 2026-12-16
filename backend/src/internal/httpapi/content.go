package httpapi

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"net/http"
	"os"
	"strconv"
	"time"

	"deckdrop/internal/vfs"
)

// Au-delà, un fichier n'est plus raisonnablement modifiable dans une page.
const maxContent = 5 << 20

const versionHeader = "X-Content-Version"

var (
	errTooLarge = errors.New("fichier trop gros pour l'éditeur")
	errChanged  = errors.New("le fichier a changé depuis son ouverture")
)

// editable désigne le vrai fichier. Sur le Deck, un lien symbolique est suivi :
// l'enregistrement remplacerait sinon le lien par une copie.
func (a *API) editable(r *http.Request) (f vfs.FS, path, source string, err error) {
	source, path = r.URL.Query().Get("src"), r.URL.Query().Get("path")
	f, _, err = a.Source(source)
	if err == nil && f == vfs.FS(a.Files) {
		path, err = a.Files.Resolve(path)
	}
	return f, path, source, err
}

func readContent(r *http.Request, f vfs.FS, path string) ([]byte, error) {
	in, err := f.Open(r.Context(), path, 0)
	if err != nil {
		return nil, err
	}
	defer in.Close()
	data, err := io.ReadAll(io.LimitReader(in, maxContent+1))
	if err == nil && len(data) > maxContent {
		err = errTooLarge
	}
	return data, err
}

func contentVersion(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

// contentRead renvoie les octets tels quels : l'éditeur gère encodage et fins de ligne.
func (a *API) contentRead(w http.ResponseWriter, r *http.Request) {
	f, path, source, err := a.editable(r)
	var data []byte
	if err == nil {
		data, err = readContent(r, f, path)
	}
	if err != nil {
		a.failContent(w, source, err)
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Length", strconv.Itoa(len(data)))
	w.Header().Set(versionHeader, contentVersion(data))
	_, _ = w.Write(data)
}

// contentWrite enregistre seulement si le fichier est resté celui que l'éditeur a lu.
func (a *API) contentWrite(w http.ResponseWriter, r *http.Request) {
	defer a.Inhibit.Hold()()
	_ = http.NewResponseController(w).SetReadDeadline(time.Now().Add(time.Minute))
	f, path, source, err := a.editable(r)
	if err != nil {
		a.failContent(w, source, err)
		return
	}
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxContent))
	if err != nil {
		if errors.As(err, new(*http.MaxBytesError)) {
			err = errTooLarge
		} else {
			err = io.ErrUnexpectedEOF
		}
		a.failContent(w, source, err)
		return
	}
	a.saving.Lock()
	defer a.saving.Unlock()
	current, err := readContent(r, f, path)
	if err == nil && contentVersion(current) != r.Header.Get(versionHeader) {
		err = errChanged
	}
	if err == nil && f == vfs.FS(a.Files) {
		// Le remplacement passe par le dossier : sans ce contrôle, il réussirait
		// même sur un fichier que l'utilisateur n'a pas le droit de modifier.
		var out *os.File
		if out, err = os.OpenFile(path, os.O_WRONLY, 0); err == nil {
			out.Close()
		}
	}
	if err == nil {
		err = f.Create(r.Context(), path, bytes.NewReader(data), int64(len(data)), time.Now(), true)
	}
	if err != nil {
		a.failContent(w, source, err)
		return
	}
	reply(w, map[string]string{"version": contentVersion(data)})
}

func (a *API) failContent(w http.ResponseWriter, source string, err error) {
	switch {
	case errors.Is(err, errTooLarge):
		fail(w, http.StatusRequestEntityTooLarge, "too_large", err.Error())
	case errors.Is(err, errChanged):
		fail(w, http.StatusConflict, "changed", err.Error())
	case errors.Is(err, io.ErrUnexpectedEOF):
		fail(w, http.StatusBadRequest, "interrupted", "envoi incomplet")
	default:
		failSource(w, source, err)
	}
}
