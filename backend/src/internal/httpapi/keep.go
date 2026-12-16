package httpapi

import (
	"encoding/json"
	"net/http"

	"deckdrop/internal/history"
)

func (a *API) prefsGet(w http.ResponseWriter, _ *http.Request) { reply(w, a.Prefs.Get()) }

func (a *API) prefsSet(w http.ResponseWriter, r *http.Request) {
	var raw json.RawMessage
	if !read(w, r, &raw) {
		return
	}
	if err := a.Prefs.Set(raw); err != nil {
		failWith(w, err)
		return
	}
	reply(w, a.Prefs.Get())
}

func (a *API) historyList(w http.ResponseWriter, _ *http.Request) { reply(w, a.History.List()) }

// historyAdd reçoit ce que seule la page connaît : ses envois et les copies vers le poste.
func (a *API) historyAdd(w http.ResponseWriter, r *http.Request) {
	var e history.Entry
	if !read(w, r, &e) {
		return
	}
	if err := a.History.Add(e); err != nil {
		failWith(w, err)
		return
	}
	reply(w, map[string]bool{"ok": true})
}

func (a *API) historyClear(w http.ResponseWriter, _ *http.Request) {
	if err := a.History.Clear(); err != nil {
		failWith(w, err)
		return
	}
	reply(w, map[string]bool{"ok": true})
}
