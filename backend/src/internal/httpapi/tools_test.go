package httpapi

import (
	"encoding/json"
	"fmt"
	"log"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"deckdrop/internal/history"
	"deckdrop/internal/jobs"
	"deckdrop/internal/usage"
)

// find lance une recherche et renvoie les noms trouvés, puis la dernière ligne.
func (e *env) find(dir, query, more string) (names []string, last map[string]any) {
	e.t.Helper()
	w := e.do("GET", "/api/search?src=deck&path="+url.QueryEscape(dir)+"&q="+url.QueryEscape(query)+more, nil, nil)
	if w.Code != 200 {
		e.t.Fatal(w.Code, w.Body)
	}
	for line := range strings.Lines(w.Body.String()) {
		var x map[string]any
		if err := json.Unmarshal([]byte(line), &x); err != nil {
			e.t.Fatal(line, err)
		}
		if x["done"] != nil {
			last = x
			continue
		}
		names = append(names, x["name"].(string))
	}
	if last == nil {
		e.t.Fatal("fin de recherche absente")
	}
	return names, last
}

func TestRecherche(t *testing.T) {
	e := setup(t)
	e.login()
	e.write("photos/Été 2026/plage.JPG", "x")
	e.write("photos/ete.txt", "x")
	e.write("photos/.cache/été.tmp", "x")
	e.write("photos/a/b/c/Été à la mer.mkv", "x")
	os.Symlink(filepath.Join(e.home, "photos"), filepath.Join(e.home, "photos/boucle"))
	dir := filepath.Join(e.home, "photos")
	if got, _ := e.find(dir, "ÉTÉ", ""); !slices.Equal(got, []string{"Été 2026", "ete.txt", "Été à la mer.mkv"}) {
		t.Errorf("%q", got)
	}
	if got, _ := e.find(dir, "mer ete", ""); !slices.Equal(got, []string{"Été à la mer.mkv"}) {
		t.Errorf("%q", got)
	}
	if got, _ := e.find(dir, "*.jpg", ""); !slices.Equal(got, []string{"plage.JPG"}) {
		t.Errorf("%q", got)
	}
	if got, _ := e.find(dir, "tmp", "&hidden=1"); !slices.Equal(got, []string{"été.tmp"}) {
		t.Errorf("%q", got)
	}
	if got, _ := e.find(dir, "  ", ""); got != nil {
		t.Errorf("recherche vide : %q", got)
	}
	// Les réglages ne doivent pas se trouver non plus.
	if got, _ := e.find(e.home, "deckdrop", "&hidden=1"); got != nil {
		t.Errorf("réglages trouvés : %q", got)
	}
	for i := range maxFound + 5 {
		e.write(fmt.Sprintf("beaucoup/n%d", i), "")
	}
	if got, last := e.find(filepath.Join(e.home, "beaucoup"), "n", ""); len(got) != maxFound || last["more"] != true {
		t.Error(len(got), last)
	}
}

func TestFavorisSuivent(t *testing.T) {
	e := setup(t)
	e.login()
	file := e.write("jeux/saves/partie.sav", "x")
	dir, sub := filepath.Join(e.home, "jeux"), filepath.Dir(file)
	for _, f := range []string{dir, sub, file} {
		if code, _ := e.json("POST", "/api/favorites", map[string]any{"src": "deck", "path": f, "dir": f != file, "name": "surnom", "on": true}); code != 200 {
			t.Fatal(code)
		}
	}
	paths := func() (out []string) {
		for _, f := range e.api.Favorites.List() {
			if f.Name != "surnom" {
				t.Error("surnom perdu")
			}
			rel, _ := filepath.Rel(e.home, f.Path)
			out = append(out, rel)
		}
		return out
	}
	if code, _ := e.json("POST", "/api/rename", map[string]string{"src": "deck", "path": dir, "name": "mes jeux"}); code != 200 {
		t.Fatal(code)
	}
	if got := paths(); !slices.Equal(got, []string{"mes jeux", "mes jeux/saves", "mes jeux/saves/partie.sav"}) {
		t.Fatal("après un renommage", got)
	}
	os.Mkdir(filepath.Join(e.home, "ailleurs"), 0o755)
	e.job(jobs.Spec{Kind: "move", Src: "deck", Dst: "deck", Paths: []string{filepath.Join(e.home, "mes jeux/saves")}, Dir: filepath.Join(e.home, "ailleurs")})
	if got := paths(); !slices.Equal(got, []string{"mes jeux", "ailleurs/saves", "ailleurs/saves/partie.sav"}) {
		t.Fatal("après un déplacement", got)
	}
	// Une copie laisse les favoris sur l'original.
	e.job(jobs.Spec{Kind: "copy", Src: "deck", Dst: "deck", Paths: []string{filepath.Join(e.home, "ailleurs/saves")}, Dir: filepath.Join(e.home, "mes jeux")})
	if got := paths(); got[1] != "ailleurs/saves" {
		t.Fatal("après une copie", got)
	}
}

func (e *env) trashed() (out []map[string]any) {
	json.Unmarshal(e.do("GET", "/api/trash", nil, nil).Body.Bytes(), &out)
	return out
}

func TestCorbeilleRestaurer(t *testing.T) {
	e := setup(t)
	e.login()
	throw := func(paths ...string) {
		e.job(jobs.Spec{Kind: "trash", Src: "deck", Paths: paths})
	}
	id := func(name string) string {
		for _, i := range e.trashed() {
			if i["name"] == name {
				return i["id"].(string)
			}
		}
		t.Fatal("absent de la corbeille :", name)
		return ""
	}
	a, b := e.write("a.txt", "ancien"), e.write("d/b.txt", "b")
	throw(a, b)
	e.write("a.txt", "nouveau")
	code, body := e.json("POST", "/api/trash/restore", map[string]any{"ids": []string{id("a.txt"), id("b.txt")}})
	if code != 409 || body["error"] != "conflict" || fmt.Sprint(body["names"]) != "[a.txt]" || len(e.trashed()) != 2 {
		t.Fatal("conflit attendu, sans rien restaurer", code, body)
	}
	if code, body = e.json("POST", "/api/trash/restore", map[string]any{"ids": []string{id("a.txt"), id("b.txt")}, "conflict": "rename"}); code != 200 {
		t.Fatal(code, body)
	}
	if content(a) != "nouveau" || content(filepath.Join(e.home, "a (1).txt")) != "ancien" || content(b) != "b" || len(e.trashed()) != 0 {
		t.Fatal("garder les deux")
	}
	throw(a)
	e.write("a.txt", "encore")
	if code, _ = e.json("POST", "/api/trash/restore", map[string]any{"ids": []string{id("a.txt")}, "conflict": "skip"}); code != 200 || content(a) != "encore" || len(e.trashed()) != 1 {
		t.Fatal("ignorer laisse dans la corbeille", code)
	}

	// Une note trafiquée ne fait créer aucun dossier dans les réglages.
	bin := filepath.Join(e.home, ".local/share/Trash")
	os.WriteFile(filepath.Join(bin, "files/piege"), []byte("x"), 0o600)
	inside := filepath.Join(e.settings, "nouveau/piege")
	os.WriteFile(filepath.Join(bin, "info/piege.trashinfo"), []byte("[Trash Info]\nPath="+inside+"\nDeletionDate=2026-01-01T00:00:00\n"), 0o600)
	if code, _ = e.json("POST", "/api/trash/restore", map[string]any{"ids": []string{id("piege")}}); code == 200 {
		t.Error("restauré dans les réglages")
	}
	if _, err := os.Stat(filepath.Dir(inside)); err == nil {
		t.Error("dossier créé dans les réglages")
	}
}

func TestCorbeilleTaillesEtDelai(t *testing.T) {
	e := setup(t)
	e.login()
	e.write("gros/a/b.bin", strings.Repeat("x", 5000))
	old := e.write("vieux.txt", "x")
	e.job(jobs.Spec{Kind: "trash", Src: "deck", Paths: []string{filepath.Join(e.home, "gros"), old}})
	size := 0.0
	for range 100 {
		for _, i := range e.trashed() {
			if i["name"] == "gros" && i["measuring"] == nil {
				size = i["size"].(float64)
			}
		}
		if size > 0 {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if size != 5000 {
		t.Error("taille du dossier", size)
	}
	note := filepath.Join(e.home, ".local/share/Trash/info/vieux.txt.trashinfo")
	day := time.Now().AddDate(0, 0, -8).Format("2006-01-02T15:04:05")
	os.WriteFile(note, []byte("[Trash Info]\nPath="+old+"\nDeletionDate="+day+"\n"), 0o600)
	if n := e.api.Trash.Expire(30 * 24 * time.Hour); n != 0 {
		t.Error("supprimé trop tôt")
	}
	if n := e.api.Trash.Expire(7 * 24 * time.Hour); n != 1 || len(e.trashed()) != 1 {
		t.Error("délai ignoré", n)
	}
	if code, _ := e.json("PUT", "/api/trash/auto", map[string]int{"days": 1}); code != 400 {
		t.Error("délai inconnu accepté", code)
	}
	if code, body := e.json("PUT", "/api/trash/auto", map[string]int{"days": 30}); code != 200 || body["days"] != 30.0 {
		t.Error(code, body)
	}
}

func (e *env) usage(path, more string) (out usage.Report) {
	e.t.Helper()
	for range 200 {
		w := e.do("GET", "/api/usage?path="+url.QueryEscape(path)+more, nil, nil)
		if w.Code != 200 {
			e.t.Fatal(w.Code, w.Body)
		}
		out = usage.Report{}
		json.Unmarshal(w.Body.Bytes(), &out)
		if more = ""; !out.Computing {
			return out
		}
		time.Sleep(10 * time.Millisecond)
	}
	e.t.Fatal("mesure sans fin")
	return out
}

func TestUsage(t *testing.T) {
	e := setup(t)
	e.login()
	big := e.write("films/vacances/long.mkv", strings.Repeat("x", 3<<20))
	e.write("films/court.txt", "x")
	os.Link(big, filepath.Join(e.home, "films/copie-liee.mkv"))
	steam := ".local/share/Steam/steamapps/"
	e.write(steam+"appmanifest_10.acf", `"AppState" { "appid" "10" "name" "Jeu" "installdir" "Jeu" }`)
	e.write(steam+"compatdata/10/pfx/a", "x")
	e.write(steam+"compatdata/20/pfx/a", "x")
	e.write(steam+"compatdata/30/pfx/a", "x")
	e.write(steam+"compatdata/0/pfx/a", "x")
	e.write(steam+"shadercache/20/a", "x")
	e.write(steam+"compatdata/3000000000/pfx/a", "x")
	e.write(steam+"libraryfolders.vdf", `"libraryfolders" { "1" { "path" "/run/media/absente" "apps" { "30" "123" } } }`)
	e.write(".local/share/Steam/userdata/7/config/shortcuts.vdf", "illisible")

	r := e.usage(e.home, "")
	if r.Entries[0].Name != "films" || r.Entries[0].Size < 3<<20 || r.Entries[0].Size > 4<<20 || len(r.Biggest) != 1 {
		t.Fatalf("%+v", r)
	}
	var left []string
	for _, l := range r.Leftovers {
		left = append(left, l.Kind+" "+l.App)
	}
	slices.Sort(left)
	// 10 est installé, 30 est sur une carte absente, 0 sert à Steam, et les raccourcis
	// illisibles empêchent de juger le jeu non Steam.
	if !slices.Equal(left, []string{"prefix 20", "shaders 20"}) {
		t.Error(left)
	}
	for _, x := range r.Entries {
		if strings.Contains(x.Path, "settings/deckdrop") {
			t.Error("réglages visibles")
		}
	}
	os.RemoveAll(filepath.Join(e.home, "films/vacances"))
	if r := e.usage(filepath.Join(e.home, "films"), ""); slices.ContainsFunc(r.Entries, func(i usage.Item) bool { return i.Name == "vacances" }) || len(r.Leftovers) != 0 {
		t.Errorf("élément effacé encore montré : %+v", r)
	}
	if w := e.do("GET", "/api/usage?path=/etc", nil, nil); w.Code != 400 {
		t.Error("hors d'un volume", w.Code)
	}
}

func TestRapportSansRienDePersonnel(t *testing.T) {
	e := setup(t)
	e.login()
	e.webdav(t)
	old := log.Writer()
	log.SetOutput(e.api.Log)
	defer log.SetOutput(old)
	log.Printf("copy %s : %v", e.home+"/Mes papiers/impots 2026.pdf", "accès refusé")
	log.Printf("extract dossier privé/lettre.txt : existe déjà")
	log.Printf("connexion abcdef : dial tcp 192.168.1.77:22: connect: connection refused")
	log.Printf("connexion abcdef : lookup nas-de-marin.local on [fe80::1%%wlan0]:53: no such host")
	log.Printf(`erreur interne : Get "http://marin:secret-marin@nas/dav": EOF`)
	log.Printf("erreur interne : open /home/deck/Photos de Zoé.jpg: permission denied")
	log.Printf("connexion refusée pour marin")
	e.api.History.Add(history.Entry{Kind: "copy", State: "failed", Name: "testament.odt", Errors: []string{"testament.odt : accès refusé", "x.txt : open /home/deck/testament.odt: input/output error"}})
	code, body := e.json("GET", "/api/report", nil)
	text, _ := body["text"].(string)
	if code != 200 {
		t.Fatal(code, body)
	}
	for _, private := range []string{"impots", "papiers", "lettre", "privé/", "192.168", "nas-de", "fe80", "marin", "secret", "Zoé", "testament", e.home, e.auth.Code()} {
		if strings.Contains(text, private) {
			t.Errorf("« %s » est dans le rapport :\n%s", private, text)
		}
	}
	for _, useful := range []string{"accès refusé", "connection refused", "no such host", "permission denied", "input/output error", "webdav", "existe déjà"} {
		if !strings.Contains(text, useful) {
			t.Errorf("« %s » manque :\n%s", useful, text)
		}
	}
}
