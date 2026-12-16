package httpapi

import (
	"errors"
	"net/http"

	"deckdrop/internal/remote"
)

// remoteList renvoie les connexions du Deck. Quand les navigateurs gardent les leurs,
// cette liste scellée leur sert de point de départ.
func (a *API) remoteList(w http.ResponseWriter, _ *http.Request) {
	if a.InBrowser() {
		reply(w, a.Remotes.Export())
		return
	}
	reply(w, a.Remotes.List())
}

func (a *API) remoteSave(w http.ResponseWriter, r *http.Request) {
	var c remote.Config
	if !read(w, r, &c) {
		return
	}
	var saved any
	var err error
	if a.InBrowser() {
		saved, err = a.Remotes.SaveVisitor(r.Context(), c)
	} else {
		saved, err = a.Remotes.Save(r.Context(), c)
	}
	if err != nil {
		if errors.As(err, new(*remote.HostKeyError)) || errors.Is(err, remote.ErrInvalid) || errors.Is(err, remote.ErrSecret) || errors.Is(err, remote.ErrUnknown) {
			failWith(w, err)
		} else {
			failSource(w, "nouvelle", err)
		}
		return
	}
	reply(w, saved)
}

func (a *API) remoteRestore(w http.ResponseWriter, r *http.Request) {
	var body struct{ Sealed []string }
	if !readMax(w, r, &body, 1<<20) {
		return
	}
	if !a.InBrowser() || len(body.Sealed) > 100 {
		fail(w, http.StatusConflict, "storage_changed", "les connexions sont gardées par le plugin")
		return
	}
	reply(w, a.Remotes.Restore(body.Sealed))
}
