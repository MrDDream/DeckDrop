package httpapi

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"golang.org/x/net/webdav"

	"deckdrop/internal/remote"
)

func TestApercu(t *testing.T) {
	e := setup(t)
	video := e.write("film.mp4", "0123456789")
	get := func(src, path, span string) *httptest.ResponseRecorder {
		q := url.Values{"src": {src}, "path": {path}}
		return e.do("GET", "/api/preview?"+q.Encode(), nil, func(r *http.Request) {
			r.Header.Del(guardHeader)
			if span != "" {
				r.Header.Set("Range", span)
			}
		})
	}
	if w := get("deck", video, ""); w.Code != 401 {
		t.Fatal("aperçu sans connexion", w.Code)
	}
	e.login()
	if w := get("deck", video, ""); w.Code != 200 || w.Body.String() != "0123456789" || w.Header().Get("Content-Type") != "video/mp4" {
		t.Fatal(w.Code, w.Header())
	}
	if w := get("deck", e.write("son.mp3", "x"), ""); w.Header().Get("Content-Type") != "audio/mpeg" {
		t.Fatal(w.Header())
	}
	if w := get("deck", e.write("page.html", "<script>"), ""); w.Code != 415 {
		t.Fatal(w.Code)
	}
	if w := get("deck", e.write("dessin.svg", "<svg/>"), ""); !strings.HasPrefix(w.Header().Get("Content-Security-Policy"), "sandbox;") {
		t.Fatal(w.Header())
	}
	if w := get("deck", filepath.Join(e.settings, "a.png"), ""); w.Code == 200 {
		t.Fatal("réglages lisibles")
	}

	// Même lecture partielle depuis un serveur distant.
	id := e.webdav(t)["id"].(string)
	for _, src := range []struct{ name, path string }{{"deck", video}, {id, "/film.mp4"}} {
		for span, want := range map[string]string{"bytes=2-4": "234", "bytes=7-": "789", "bytes=-2": "89"} {
			if w := get(src.name, src.path, span); w.Code != 206 || w.Body.String() != want {
				t.Errorf("%s %s : %d %q", src.name, span, w.Code, w.Body)
			}
		}
	}
}

// webdav connecte un petit serveur qui partage le dossier personnel.
func (e *env) webdav(t *testing.T) map[string]any {
	t.Helper()
	dav := &webdav.Handler{FileSystem: webdav.Dir(e.home), LockSystem: webdav.NewMemLS()}
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if user, pass, _ := r.BasicAuth(); user != "marin" || pass != "secret-marin" {
			w.WriteHeader(401)
			return
		}
		dav.ServeHTTP(w, r)
	}))
	t.Cleanup(s.Close)
	code, saved := e.json("POST", "/api/remotes", remote.Config{Type: "webdav", Name: "NAS", URL: s.URL, User: "marin", Password: "secret-marin"})
	if code != 200 {
		t.Fatal(code, saved)
	}
	return saved
}

func TestServeursGardesParLeNavigateur(t *testing.T) {
	e := setup(t)
	e.login()
	if code, _ := e.json("POST", "/api/remotes/restore", map[string]any{"sealed": []string{}}); code != 409 {
		t.Fatal("restauration acceptée en mode plugin", code)
	}
	inBrowser.Store(true)
	e.write("a.txt", "a")
	saved := e.webdav(t)
	sealed := saved["sealed"].(string)
	raw, _ := json.Marshal(saved)
	if strings.Contains(string(raw), "secret-marin") || strings.Contains(sealed, "secret") || len(sealed) < 50 {
		t.Fatal("mot de passe visible", string(raw))
	}
	if list := content(filepath.Join(e.settings, "connexions.json")); list != "absent" {
		t.Fatal("serveur écrit sur le Deck", list)
	}
	id := saved["id"].(string)
	// La clé, elle, reste privée.
	if i, err := os.Stat(filepath.Join(e.settings, "cle-navigateurs")); err != nil || i.Mode().Perm() != 0o600 {
		t.Fatal(err)
	}

	// Le Deck redémarre : il a tout oublié, le navigateur lui rend ses serveurs.
	store, err := remote.Open(e.settings)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.Get(id); err == nil {
		t.Fatal("serveur toujours connu")
	}
	broken := sealed[:20] + "A" + sealed[21:]
	if broken == sealed {
		broken = sealed[:20] + "B" + sealed[21:]
	}
	got := store.Restore([]string{broken, "n'importe quoi", sealed})
	if len(got) != 1 || got[0].ID != id || got[0].Password != "" || !got[0].HasPassword {
		t.Fatalf("%+v", got)
	}
	f, err := store.Get(id)
	if err != nil {
		t.Fatal(err)
	}
	if list, err := f.List(t.Context(), "/"); err != nil || len(list) == 0 {
		t.Fatal(list, err)
	}
	store.ForgetVisitors()
	if _, err := store.Get(id); err == nil {
		t.Fatal("serveur gardé après le changement de mode")
	}
}

func TestReglagesEtHistorique(t *testing.T) {
	e := setup(t)
	e.login()
	if code, got := e.json("GET", "/api/preferences", nil); code != 200 || len(got) != 0 {
		t.Fatal(code, got)
	}
	if code, got := e.json("PUT", "/api/preferences", map[string]any{"theme": "light"}); code != 200 || got["theme"] != "light" {
		t.Fatal(code, got)
	}
	if _, got := e.json("GET", "/api/preferences", nil); got["theme"] != "light" {
		t.Fatal(got)
	}
	if code, _ := e.json("PUT", "/api/preferences", []string{"non"}); code != 400 {
		t.Fatal(code)
	}

	for _, kind := range []string{"upload", "copy"} {
		if code, got := e.json("POST", "/api/history", map[string]any{"kind": kind, "name": kind, "state": "done", "bytes": 5}); code != 200 {
			t.Fatal(code, got)
		}
	}
	if code, _ := e.json("POST", "/api/history", map[string]any{"kind": "autre", "state": "done"}); code != 400 {
		t.Fatal(code)
	}
	var list []struct{ Name string }
	json.Unmarshal(e.do("GET", "/api/history", nil, nil).Body.Bytes(), &list)
	if len(list) != 2 || list[0].Name != "copy" {
		t.Fatal(list)
	}
	e.json("DELETE", "/api/history", nil)
	json.Unmarshal(e.do("GET", "/api/history", nil, nil).Body.Bytes(), &list)
	if len(list) != 0 {
		t.Fatal(list)
	}
}
