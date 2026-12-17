package httpapi

import (
	"net/http"
	"slices"

	"deckdrop/internal/vfs"
)

/* Appareils connectés */

func (a *API) deviceList(w http.ResponseWriter, r *http.Request) {
	token := ""
	if c, err := r.Cookie(cookieName); err == nil {
		token = c.Value
	}
	reply(w, a.Auth.Devices(token))
}

func (a *API) deviceForget(w http.ResponseWriter, r *http.Request) {
	if err := a.Auth.Disconnect(r.PathValue("id")); err != nil {
		failWith(w, err)
		return
	}
	reply(w, map[string]bool{"ok": true})
}

/* Limite de vitesse */

// Speeds sont les débits proposés, en Mo/s. 0 : aucune limite.
var Speeds = []int{0, 1, 2, 5, 10, 20, 50}

// Local indique une source lue sur le Deck lui-même, sans passer par le réseau.
func Local(source string) bool { return source == "" || source == vfs.Deck || source == SpoolSource }

func (a *API) speedGet(w http.ResponseWriter, _ *http.Request) {
	limit, game := a.Speed()
	reply(w, map[string]any{"limit": limit, "game": game, "active": a.Pace.Rate() > 0})
}

func (a *API) speedSet(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Limit int
		Game  bool
	}
	if !read(w, r, &body) {
		return
	}
	if !slices.Contains(Speeds, body.Limit) {
		fail(w, http.StatusBadRequest, "bad_request", "débit inconnu")
		return
	}
	if err := a.SetSpeed(body.Limit, body.Game); err != nil {
		failWith(w, err)
		return
	}
	a.speedGet(w, r)
}
