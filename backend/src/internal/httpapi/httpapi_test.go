package httpapi

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"fmt"
	"hash/crc32"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"testing/fstest"
	"time"

	"deckdrop/internal/auth"
	"deckdrop/internal/config"
	"deckdrop/internal/diag"
	"deckdrop/internal/favorites"
	"deckdrop/internal/files"
	"deckdrop/internal/games"
	"deckdrop/internal/history"
	"deckdrop/internal/inhibit"
	"deckdrop/internal/jobs"
	"deckdrop/internal/pace"
	"deckdrop/internal/prefs"
	"deckdrop/internal/remote"
	"deckdrop/internal/running"
	"deckdrop/internal/saves"
	"deckdrop/internal/script"
	"deckdrop/internal/steam"
	"deckdrop/internal/system"
	"deckdrop/internal/trash"
	"deckdrop/internal/upload"
	"deckdrop/internal/usage"
)

type env struct {
	t        *testing.T
	api      *API
	store    *config.Store
	auth     *auth.Auth
	h        http.Handler
	home     string
	settings string
	cookie   *http.Cookie
}

// inBrowser simule l'option « garder dans le navigateur » du plugin.
var inBrowser atomic.Bool

// steamClient joue le rôle du panneau du plugin.
var steamClient func(api *API, question map[string]any)

func setup(t *testing.T) *env {
	home := t.TempDir()
	settings := filepath.Join(home, "homebrew", "settings", "deckdrop")
	store, err := config.Open(settings)
	if err != nil {
		t.Fatal(err)
	}
	a, err := auth.New(store)
	if err != nil {
		t.Fatal(err)
	}
	f, err := files.New(home, settings)
	if err != nil {
		t.Fatal(err)
	}
	web := fstest.MapFS{"index.html": {Data: []byte("<title>DeckDrop</title>")}}
	api := &API{Auth: a, Files: f, Uploads: upload.New(f), Inhibit: inhibit.New(), Web: web, Hostname: "steamdeck"}
	t.Cleanup(api.Inhibit.Close)
	api.Spool = filepath.Join(settings, "envois")
	if err := os.Mkdir(filepath.Join(settings, "transferts"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := PrepareSpool(api.Spool, nil); err != nil {
		t.Fatal(err)
	}
	if api.Remotes, err = remote.Open(settings); err != nil {
		t.Fatal(err)
	}
	if api.Prefs, err = prefs.Open(settings); err != nil {
		t.Fatal(err)
	}
	api.History, api.InBrowser = history.Open(settings), func() bool { return inBrowser.Load() }
	inBrowser.Store(false)
	if api.Favorites, err = favorites.Open(settings); err != nil {
		t.Fatal(err)
	}
	api.Games, api.Trash = games.New(f), trash.New(f)
	api.System = system.New(f, api.Games)
	days := 0
	api.TrashAge, api.SetTrashAge = func() int { return days }, func(n int) error { days = n; return nil }
	api.ScriptsOn = func() bool { return store.Get().Scripts }
	api.Scripts = script.New(f.Home, func() func() { return func() {} })
	api.Steam = steam.New(func(_ string, data any) {
		if steamClient != nil {
			go steamClient(api, data.(map[string]any))
		}
	})
	t.Cleanup(func() { api.Scripts.StopAll(); steamClient = nil })
	api.Running = running.New(filepath.Join(settings, "proc"))
	if api.Saves, err = saves.Open(settings, f, api.Running.Has); err != nil {
		t.Fatal(err)
	}
	api.Speed = func() (int, bool) { d := store.Get(); return d.Speed, d.SpeedGame }
	api.SetSpeed = func(limit int, game bool) error {
		return store.Update(func(d *config.Data) { d.Speed, d.SpeedGame = limit, game })
	}
	api.Pace = &pace.Limiter{Rate: func() int64 { return int64(store.Get().Speed) * 1e6 }}
	api.Usage, api.Log = usage.New(f, api.Games), &diag.Log{}
	api.Jobs = jobs.New(jobs.Options{Moved: api.Moved, Open: api.OpenAny, Trash: api.Trash.Put, Dir: filepath.Join(settings, "transferts"), Forget: api.ForgetJob, Pace: api.Pace, Local: Local, Awake: func() func() { return func() {} }})
	return &env{t: t, api: api, store: store, auth: a, h: api.Handler(), home: f.Home, settings: settings}
}

func (e *env) do(method, target string, body []byte, edit func(*http.Request)) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, target, bytes.NewReader(body))
	r.Host, r.RemoteAddr = "192.168.1.20:8787", "192.168.1.5:4000"
	r.Header.Set(guardHeader, "1")
	if e.cookie != nil {
		r.AddCookie(e.cookie)
	}
	if edit != nil {
		edit(r)
	}
	w := httptest.NewRecorder()
	e.h.ServeHTTP(w, r)
	return w
}

func (e *env) login() {
	e.t.Helper()
	w := e.do("POST", "/api/login", fmt.Appendf(nil, `{"password":%q}`, e.auth.Code()), nil)
	if w.Code != 200 {
		e.t.Fatal(w.Code, w.Body)
	}
	e.cookie = w.Result().Cookies()[0]
	if !e.cookie.HttpOnly || e.cookie.SameSite != http.SameSiteStrictMode {
		e.t.Fatal("cookie mal protégé")
	}
}

func TestSessionObligatoire(t *testing.T) {
	e := setup(t)
	for _, c := range [][2]string{{"GET", "/api/places"}, {"GET", "/api/files?path=/"}, {"POST", "/api/uploads"}, {"PATCH", "/api/uploads/x"}, {"DELETE", "/api/uploads/x"}, {"GET", "/api/inconnu"}, {"GET", "/api/download?path=/etc/passwd"}, {"GET", "/api/games/x/cover"}, {"GET", "/api/games/x/options"}, {"PUT", "/api/games/x/options"}, {"GET", "/api/remotes"}, {"POST", "/api/jobs"}, {"GET", "/api/system"}, {"GET", "/api/content?path=/etc/hostname"}, {"PUT", "/api/content?path=/etc/hostname"}, {"GET", "/api/search?src=deck&path=/&q=a"}, {"GET", "/api/usage?path=/"}, {"GET", "/api/report"}, {"PUT", "/api/trash/auto"}, {"POST", "/api/mode"}, {"POST", "/api/scripts"}, {"GET", "/api/scripts/x"}, {"POST", "/api/scripts/x/input"}, {"GET", "/api/steam?path=/x.exe"}, {"POST", "/api/steam"}, {"GET", "/api/devices"}, {"DELETE", "/api/devices/x"}, {"PUT", "/api/speed"}, {"GET", "/api/screenshots"}, {"PUT", "/api/games/x/cover"}, {"GET", "/api/games/x/saves"}, {"POST", "/api/games/x/saves"}, {"POST", "/api/games/x/saves/restore"}, {"GET", "/api/duplicates?path=/"}, {"GET", "/api/tree?path=/"}, {"POST", "/api/archive"}} {
		if w := e.do(c[0], c[1], nil, nil); w.Code != 401 {
			t.Errorf("%v : %d", c, w.Code)
		}
	}
	e.login()
	if w := e.do("GET", "/api/places", nil, nil); w.Code != 200 {
		t.Fatal(w.Code)
	}
	e.do("POST", "/api/logout", nil, nil)
	if w := e.do("GET", "/api/places", nil, nil); w.Code != 401 {
		t.Fatal("session encore valide après déconnexion")
	}
}

// Ces protections doivent tenir même lorsque le mot de passe est désactivé.
func TestProtectionsSansMotDePasse(t *testing.T) {
	e := setup(t)
	if err := e.auth.Disable(); err != nil {
		t.Fatal(err)
	}
	target := "/api/files?path=" + url.QueryEscape(e.home)
	cases := []struct {
		name string
		edit func(*http.Request)
		want int
	}{
		{"normal", nil, 200},
		{"nom local", func(r *http.Request) { r.Host = "SteamDeck.local:8787" }, 200},
		{"même origine", func(r *http.Request) { r.Header.Set("Origin", "http://192.168.1.20:8787") }, 200},
		{"sans en-tête", func(r *http.Request) { r.Header.Del(guardHeader) }, 403},
		{"autre site", func(r *http.Request) { r.Header.Set("Origin", "https://pirate.example") }, 403},
		{"origine nulle", func(r *http.Request) { r.Header.Set("Origin", "null") }, 403},
		{"DNS rebinding", func(r *http.Request) { r.Host = "pirate.example:8787" }, 421},
		{"client Internet", func(r *http.Request) { r.RemoteAddr = "8.8.8.8:4000" }, 403},
	}
	for _, c := range cases {
		if w := e.do("GET", target, nil, c.edit); w.Code != c.want {
			t.Errorf("%s : %d, attendu %d", c.name, w.Code, c.want)
		}
	}
}

func TestReglagesInaccessibles(t *testing.T) {
	e := setup(t)
	e.login()
	os.Symlink(e.settings, filepath.Join(e.home, "raccourci"))
	for _, p := range []string{e.settings, filepath.Join(e.home, "raccourci"), e.home + "/homebrew/../homebrew/settings/deckdrop"} {
		if w := e.do("GET", "/api/files?path="+url.QueryEscape(p), nil, nil); w.Code != 403 {
			t.Errorf("%s : %d", p, w.Code)
		}
		body, _ := json.Marshal(upload.Request{Dir: p, Name: "deckdrop.json", Conflict: upload.Replace})
		if w := e.do("POST", "/api/uploads", body, nil); w.Code != 403 {
			t.Errorf("envoi dans %s : %d", p, w.Code)
		}
	}
	w := e.do("GET", "/api/files?path="+url.QueryEscape(filepath.Dir(e.settings)), nil, nil)
	if w.Code != 200 || strings.Contains(w.Body.String(), `"deckdrop"`) {
		t.Fatal("dossier privé visible :", w.Body)
	}
}

func TestEnvoiComplet(t *testing.T) {
	e := setup(t)
	e.login()
	server := httptest.NewServer(e.h)
	defer server.Close()
	call := func(method, path string, body []byte, crc string) (int, map[string]any) {
		r, _ := http.NewRequest(method, server.URL+path, bytes.NewReader(body))
		r.Header.Set(guardHeader, "1")
		if crc != "" {
			r.Header.Set("X-Chunk-CRC32", crc)
		}
		r.AddCookie(e.cookie)
		res, err := http.DefaultClient.Do(r)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		raw, _ := io.ReadAll(res.Body)
		var out map[string]any
		json.Unmarshal(raw, &out)
		return res.StatusCode, out
	}
	data := []byte("bonjour le Deck")
	begin, _ := json.Marshal(upload.Request{Dir: e.home, Name: "é à.txt", Size: int64(len(data))})
	_, state := call("POST", "/api/uploads", begin, "")
	path := "/api/uploads/" + state["id"].(string)
	crc := fmt.Sprintf("%08x", crc32.ChecksumIEEE(data))
	if code, out := call("PATCH", path+"?offset=3", data, crc); code != 409 || out["offset"] != 0.0 {
		t.Fatal(code, out)
	}
	if code, out := call("PATCH", path+"?offset=0", data, crc); code != 200 {
		t.Fatal(code, out)
	}
	if code, out := call("POST", path+"/finish", nil, ""); code != 200 {
		t.Fatal(code, out)
	}
	if got, _ := os.ReadFile(filepath.Join(e.home, "é à.txt")); !bytes.Equal(got, data) {
		t.Fatal(string(got))
	}
	if code, out := call("POST", "/api/uploads", begin, ""); code != 409 || out["error"] != "exists" {
		t.Fatal(code, out)
	}
}

func TestPagesStatiques(t *testing.T) {
	e := setup(t)
	if w := e.do("GET", "/", nil, func(r *http.Request) { r.Header.Del(guardHeader) }); w.Code != 200 || !strings.Contains(w.Body.String(), "DeckDrop") {
		t.Fatal(w.Code, w.Body)
	}
	if w := e.do("GET", "/assets/absent.js", nil, nil); w.Code != 404 {
		t.Fatal(w.Code)
	}
}

func (e *env) json(method, target string, body any) (int, map[string]any) {
	e.t.Helper()
	raw, _ := json.Marshal(body)
	w := e.do(method, target, raw, nil)
	var out map[string]any
	json.Unmarshal(w.Body.Bytes(), &out)
	return w.Code, out
}

func (e *env) write(path, content string) string {
	e.t.Helper()
	full := filepath.Join(e.home, path)
	os.MkdirAll(filepath.Dir(full), 0o755)
	if err := os.WriteFile(full, []byte(content), 0o644); err != nil {
		e.t.Fatal(err)
	}
	return full
}

func (e *env) job(spec jobs.Spec) jobs.Job {
	e.t.Helper()
	raw, _ := json.Marshal(spec)
	w := e.do("POST", "/api/jobs", raw, nil)
	if w.Code != 200 {
		e.t.Fatal(w.Code, w.Body)
	}
	var started jobs.Job
	json.Unmarshal(w.Body.Bytes(), &started)
	for range 1500 { // un disque chargé peut être lent
		var list []jobs.Job
		json.Unmarshal(e.do("GET", "/api/jobs", nil, nil).Body.Bytes(), &list)
		for _, j := range list {
			if j.ID == started.ID && j.State != jobs.Queued && j.State != jobs.Running {
				return j
			}
		}
		time.Sleep(10 * time.Millisecond)
	}
	e.t.Fatal("travail sans fin")
	return jobs.Job{}
}

func content(path string) string {
	raw, err := os.ReadFile(path)
	if err != nil {
		return "absent"
	}
	return string(raw)
}

func TestCopieDeplacementEtConflits(t *testing.T) {
	e := setup(t)
	e.login()
	e.write("a/un.txt", "1")
	e.write("a/sous/deux.sh", "2")
	os.Chmod(filepath.Join(e.home, "a/sous/deux.sh"), 0o755)
	os.Symlink("un.txt", filepath.Join(e.home, "a/lien"))
	os.Mkdir(filepath.Join(e.home, "b"), 0o755)
	a, b := filepath.Join(e.home, "a"), filepath.Join(e.home, "b")

	if j := e.job(jobs.Spec{Kind: "copy", Src: "deck", Dst: "deck", Paths: []string{a}, Dir: b}); j.State != jobs.Done || j.Files != 3 {
		t.Fatal(j)
	}
	if info, err := os.Stat(b + "/a/sous/deux.sh"); err != nil || info.Mode().Perm() != 0o755 {
		t.Fatal("droit d'exécution perdu", err)
	}
	if l, _ := os.Readlink(b + "/a/lien"); l != "un.txt" {
		t.Fatal("lien non conservé :", l)
	}

	code, out := e.json("POST", "/api/jobs", jobs.Spec{Kind: "copy", Src: "deck", Dst: "deck", Paths: []string{a}, Dir: b})
	if code != 409 || out["error"] != "conflict" {
		t.Fatal(code, out)
	}
	e.write("a/un.txt", "nouveau")
	e.job(jobs.Spec{Kind: "copy", Src: "deck", Dst: "deck", Paths: []string{a}, Dir: b, Conflict: "skip"})
	if content(b+"/a/un.txt") != "1" {
		t.Fatal("« ignorer » a écrasé")
	}
	e.job(jobs.Spec{Kind: "copy", Src: "deck", Dst: "deck", Paths: []string{a}, Dir: b, Conflict: "rename"})
	if content(b+"/a (1)/un.txt") != "nouveau" || content(b+"/a/un.txt") != "1" {
		t.Fatal("« garder les deux » incorrect")
	}
	e.job(jobs.Spec{Kind: "copy", Src: "deck", Dst: "deck", Paths: []string{a}, Dir: b, Conflict: "replace"})
	if content(b+"/a/un.txt") != "nouveau" {
		t.Fatal("« remplacer » sans effet")
	}
	if j := e.job(jobs.Spec{Kind: "move", Src: "deck", Dst: "deck", Paths: []string{a + "/un.txt"}, Dir: b}); j.State != jobs.Done || content(a+"/un.txt") != "absent" || content(b+"/un.txt") != "nouveau" {
		t.Fatal(j)
	}
	// Ignorer un doublon pendant un déplacement ne doit pas perdre la source.
	e.write("a/un.txt", "source")
	e.job(jobs.Spec{Kind: "move", Src: "deck", Dst: "deck", Paths: []string{a + "/un.txt"}, Dir: b, Conflict: "skip"})
	if content(a+"/un.txt") != "source" || content(b+"/un.txt") != "nouveau" {
		t.Fatal("fichier perdu")
	}
	if code, _ := e.json("POST", "/api/jobs", jobs.Spec{Kind: "copy", Src: "deck", Dst: "deck", Paths: []string{a}, Dir: a + "/sous"}); code != 400 {
		t.Fatal("copie d'un dossier dans lui-même :", code)
	}
}

func TestCorbeille(t *testing.T) {
	e := setup(t)
	e.login()
	for range 2 { // deux fois le même nom
		p := e.write("docs/é 1%.txt", "x")
		if j := e.job(jobs.Spec{Kind: "trash", Src: "deck", Paths: []string{p}}); j.State != jobs.Done {
			t.Fatal(j)
		}
	}
	var items []trash.Item
	json.Unmarshal(e.do("GET", "/api/trash", nil, nil).Body.Bytes(), &items)
	want := filepath.Join(e.home, "docs/é 1%.txt")
	if len(items) != 2 || items[0].From != want {
		t.Fatal(items)
	}
	if code, out := e.json("POST", "/api/trash/restore", map[string]any{"ids": []string{items[0].ID}}); code != 200 || content(want) != "x" {
		t.Fatal(code, out)
	}
	if code, _ := e.json("POST", "/api/trash/restore", map[string]any{"ids": []string{items[1].ID}}); code != 409 {
		t.Fatal("restauration par-dessus un fichier :", code)
	}
	e.json("POST", "/api/trash/purge", map[string]any{"ids": []string{items[1].ID}})
	if w := e.do("GET", "/api/trash", nil, nil); strings.TrimSpace(w.Body.String()) != "[]" {
		t.Fatal(w.Body)
	}
}

func TestDossiersProteges(t *testing.T) {
	e := setup(t)
	e.login()
	os.MkdirAll(filepath.Join(e.home, ".local/share/Steam/steamapps"), 0o755)
	for _, p := range []string{"/", e.home, filepath.Dir(e.home), e.home + "/homebrew", e.home + "/.local", e.home + "/.local/share/Steam/steamapps", e.settings, e.settings + "/deckdrop.json"} {
		for _, kind := range []string{"trash", "delete"} {
			raw, _ := json.Marshal(jobs.Spec{Kind: kind, Src: "deck", Paths: []string{p}})
			if w := e.do("POST", "/api/jobs", raw, nil); w.Code == 200 {
				var j jobs.Job
				json.Unmarshal(w.Body.Bytes(), &j)
				time.Sleep(30 * time.Millisecond)
			}
		}
		if code, _ := e.json("POST", "/api/rename", map[string]string{"src": "deck", "path": p, "name": "autre"}); code == 200 {
			t.Errorf("%s renommé", p)
		}
		if _, err := os.Stat(p); err != nil {
			t.Fatalf("%s a disparu", p)
		}
	}
	if w := e.do("GET", "/api/download?path="+url.QueryEscape(e.settings+"/deckdrop.json"), nil, nil); w.Code != 403 {
		t.Fatal("réglages téléchargeables :", w.Code)
	}
	// Un dossier protégé ne doit pas non plus être vidé de son contenu.
	inside := e.write(".local/state/precieux", "ok")
	os.MkdirAll(filepath.Join(e.home, "autre/.local"), 0o755)
	for _, spec := range []jobs.Spec{
		{Kind: "delete", Src: "deck", Paths: []string{e.home + "/.local"}},
		{Kind: "delete", Src: "deck", Paths: []string{e.home}},
		{Kind: "move", Src: "deck", Dst: "deck", Paths: []string{e.home + "/.local"}, Dir: e.home + "/autre", Conflict: "replace"},
	} {
		code, _ := e.json("POST", "/api/jobs", spec)
		time.Sleep(50 * time.Millisecond)
		if content(inside) != "ok" {
			t.Fatalf("%s a vidé un dossier protégé", spec.Kind)
		}
		if code != 403 {
			t.Errorf("%s : %d", spec.Kind, code)
		}
	}
	// Supprimer un lien ne touche pas sa cible.
	kept := e.write("cible/x", "ok")
	os.Symlink(filepath.Dir(kept), filepath.Join(e.home, "lien"))
	e.job(jobs.Spec{Kind: "delete", Src: "deck", Paths: []string{e.home + "/lien"}})
	if content(kept) != "ok" {
		t.Fatal("la cible du lien a été supprimée")
	}
}

func TestZipSansReglages(t *testing.T) {
	e := setup(t)
	e.login()
	e.write("homebrew/visible.txt", "ok")
	w := e.do("GET", "/api/download?path="+url.QueryEscape(e.home+"/homebrew"), nil, func(r *http.Request) { r.Header.Del(guardHeader) })
	z, err := zip.NewReader(bytes.NewReader(w.Body.Bytes()), int64(w.Body.Len()))
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, f := range z.File {
		names = append(names, f.Name)
	}
	if got := strings.Join(names, " "); got != "homebrew/ homebrew/settings/ homebrew/visible.txt" {
		t.Fatal(got)
	}
}

func TestCreerEtRenommer(t *testing.T) {
	e := setup(t)
	e.login()
	for _, name := range []string{"..", "a/b", ""} {
		if code, _ := e.json("POST", "/api/folders", map[string]string{"src": "deck", "path": e.home, "name": name}); code != 400 {
			t.Errorf("%q : %d", name, code)
		}
	}
	e.json("POST", "/api/folders", map[string]string{"path": e.home, "name": "neuf"})
	if code, out := e.json("POST", "/api/folders", map[string]string{"path": e.home, "name": "neuf"}); code != 409 {
		t.Fatal(code, out)
	}
	e.write("x", "x")
	if code, _ := e.json("POST", "/api/rename", map[string]string{"path": e.home + "/x", "name": "neuf"}); code != 409 {
		t.Fatal("renommage par-dessus un dossier :", code)
	}
	if code, _ := e.json("POST", "/api/rename", map[string]string{"path": e.home + "/x", "name": "y"}); code != 200 || content(e.home+"/y") != "x" {
		t.Fatal(code)
	}
}

func TestEditeur(t *testing.T) {
	e := setup(t)
	e.login()
	file := e.write("jeu/config.ini", "a=1\r\nb=\xe9\r\n")
	os.Chmod(file, 0o750)
	link := filepath.Join(e.home, "lien.ini")
	os.Symlink(file, link)
	at := func(p string) string { return "/api/content?src=deck&path=" + url.QueryEscape(p) }

	w := e.do("GET", at(link), nil, nil)
	if w.Code != 200 || w.Body.String() != "a=1\r\nb=\xe9\r\n" {
		t.Fatal(w.Code, w.Body)
	}
	version := func(v string) func(*http.Request) {
		return func(r *http.Request) { r.Header.Set(versionHeader, v) }
	}
	first := w.Header().Get(versionHeader)
	if w := e.do("PUT", at(link), []byte("a=2\r\n"), version(first)); w.Code != 200 {
		t.Fatal(w.Code, w.Body)
	}
	if content(file) != "a=2\r\n" {
		t.Fatal(content(file))
	}
	if l, err := os.Readlink(link); err != nil || l != file {
		t.Fatal("lien remplacé par une copie", err)
	}
	if info, _ := os.Stat(file); info.Mode().Perm() != 0o750 {
		t.Fatal("droits perdus :", info.Mode())
	}
	// Modifié entre-temps par le jeu : refus.
	if w := e.do("PUT", at(file), []byte("perdu"), version(first)); w.Code != 409 || content(file) != "a=2\r\n" {
		t.Fatal(w.Code, w.Body)
	}
	if w := e.do("PUT", at(file), bytes.Repeat([]byte("x"), maxContent+1), version(first)); w.Code != 413 {
		t.Fatal(w.Code)
	}
	if w := e.do("GET", at(e.settings+"/deckdrop.json"), nil, nil); w.Code != 403 {
		t.Fatal("réglages lisibles :", w.Code)
	}
	if os.Getuid() != 0 {
		locked := e.write("verrou.ini", "x")
		v := e.do("GET", at(locked), nil, nil).Header().Get(versionHeader)
		os.Chmod(locked, 0o444)
		if w := e.do("PUT", at(locked), []byte("y"), version(v)); w.Code != 403 || content(locked) != "x" {
			t.Fatal("fichier en lecture seule modifié :", w.Code)
		}
	}
}

func TestFavoris(t *testing.T) {
	e := setup(t)
	e.login()
	set := func(path string, on bool) int {
		code, _ := e.json("POST", "/api/favorites", map[string]any{"src": "deck", "path": path, "dir": true, "on": on})
		return code
	}
	set("/a/../b/", true)
	set("/b", true) // déjà présent
	set("/c", true)
	set("/c", false)
	if code := set("relatif", true); code != 400 {
		t.Fatal(code)
	}
	again, err := favorites.Open(e.settings)
	if err != nil || len(again.List()) != 1 || again.List()[0].Path != "/b" {
		t.Fatal(again.List(), err)
	}
}

func TestLotRedemande(t *testing.T) {
	e := setup(t)
	e.login()
	head := fmt.Sprintf(`[{"dir":%q,"name":"a.txt","size":2,"crc":"%08x"}]`, e.home, crc32.ChecksumIEEE([]byte("aa")))
	send := func() string {
		w := e.do("POST", fmt.Sprintf("/api/uploads/batch?id=0123456789abcdef&head=%d", len(head)), []byte(head+"aa"), nil)
		if w.Code != 200 {
			t.Fatal(w.Code, w.Body)
		}
		return w.Body.String()
	}
	first := send()
	// La réponse s'est perdue : la même demande ne doit pas annoncer un doublon.
	if again := send(); again != first || strings.Contains(first, "error") || content(e.home+"/a.txt") != "aa" {
		t.Fatal(first, again)
	}
	if w := e.do("POST", "/api/uploads/batch?id=0123456789abcdef&head=999", []byte(head), nil); w.Code != 400 {
		t.Fatal(w.Code)
	}
}

func TestActionsSurUnTravail(t *testing.T) {
	e := setup(t)
	e.login()
	for _, action := range []string{"pause", "resume", "retry", "autre"} {
		if code, _ := e.json("POST", "/api/jobs/inconnu/"+action, nil); code != 400 {
			t.Errorf("%s : %d", action, code)
		}
	}
}
