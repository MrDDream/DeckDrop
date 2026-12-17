package httpapi

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"fmt"
	"image"
	"image/jpeg"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"deckdrop/internal/games"
	"deckdrop/internal/jobs"
	"deckdrop/internal/saves"
	"deckdrop/internal/usage"
)

const steamDir = ".local/share/Steam/"

// answer lit une réponse qui n'est pas un objet JSON.
func answerOf[T any](e *env, method, target string) (out T) {
	e.t.Helper()
	w := e.do(method, target, nil, nil)
	if w.Code != 200 {
		e.t.Fatal(target, w.Code, w.Body)
	}
	if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
		e.t.Fatal(err)
	}
	return out
}

func TestAppareils(t *testing.T) {
	e := setup(t)
	e.login()
	mine := e.cookie
	e.cookie = nil
	e.login()
	list := answerOf[[]map[string]any](e, "GET", "/api/devices")
	if len(list) != 2 || strings.Contains(list[0]["id"].(string), e.cookie.Value) {
		t.Fatal(list)
	}
	for _, d := range list {
		if d["current"] == false {
			if code, _ := e.json("DELETE", "/api/devices/"+d["id"].(string), nil); code != 200 {
				t.Fatal(code)
			}
		}
	}
	e.do("DELETE", "/api/devices/a", nil, nil) // un identifiant trop court ne doit viser personne
	if w := e.do("GET", "/api/places", nil, nil); w.Code != 200 {
		t.Error("l'appareil en cours a été déconnecté")
	}
	e.cookie = mine
	if w := e.do("GET", "/api/places", nil, nil); w.Code != 401 {
		t.Error("l'autre appareil est encore connecté")
	}
}

func TestLimiteDeVitesse(t *testing.T) {
	e := setup(t)
	e.login()
	if code, body := e.json("PUT", "/api/speed", map[string]any{"limit": 1, "game": false}); code != 200 || body["limit"] != 1.0 || body["active"] != true {
		t.Fatal(code, body)
	}
	if code, _ := e.json("PUT", "/api/speed", map[string]any{"limit": 3}); code != 400 {
		t.Error("débit inconnu accepté", code)
	}
	path := e.write("gros.bin", strings.Repeat("x", 600_000))
	start := time.Now()
	w := e.do("GET", "/api/download?src=deck&path="+url.QueryEscape(path), nil, nil)
	if took := time.Since(start); w.Body.Len() != 600_000 || took < 300*time.Millisecond {
		t.Error("téléchargement non limité", took)
	}
	// Une vidéo regardée dans la page passe aussi par le réseau.
	start = time.Now()
	w = e.do("GET", "/api/preview?src=deck&path="+url.QueryEscape(e.write("film.mp4", strings.Repeat("x", 600_000))), nil, nil)
	if took := time.Since(start); w.Body.Len() != 600_000 || took < 300*time.Millisecond {
		t.Error("aperçu non limité", took)
	}
	// Une copie qui reste sur le Deck n'est pas concernée.
	os.Mkdir(filepath.Join(e.home, "copie"), 0o755)
	start = time.Now()
	e.job(jobs.Spec{Kind: "copy", Src: "deck", Paths: []string{e.write("local.bin", strings.Repeat("x", 10_000_000))}, Dst: "deck", Dir: filepath.Join(e.home, "copie")})
	if took := time.Since(start); took > 8*time.Second {
		t.Error("copie locale ralentie", took)
	}
}

func (e *env) portal() {
	e.write(steamDir+"steamapps/appmanifest_620.acf", "\"AppState\"\n{\n\"appid\" \"620\"\n\"name\" \"Portal 2\"\n\"installdir\" \"Portal 2\"\n}\n")
	e.write(steamDir+"steamapps/common/Portal 2/portal2", "x")
	e.write(steamDir+"userdata/7/config/shortcuts.vdf", "\x00shortcuts\x00\x000\x00\x02appid\x00\x01\x02\x03\xc8\x01AppName\x00Rivages\x00\x01Exe\x00\"/home/deck/r.exe\"\x00\x08\x08\x08")
}

func TestCaptures(t *testing.T) {
	e := setup(t)
	e.login()
	e.portal()
	shots := steamDir + "userdata/7/760/"
	e.write(shots+"screenshots.vdf", "\"screenshots\"\n{\n\"shortcutnames\"\n{\n\"999\" \"Jeu retiré\"\n}\n}\n")
	e.write(shots+"remote/620/screenshots/20260102030405_1.jpg", "a")
	e.write(shots+"remote/620/screenshots/thumbnails/20260102030405_1.jpg", "petite")
	e.write(shots+"remote/620/screenshots/notes.txt", "x")
	e.write(shots+"remote/14412365435867496448/screenshots/20260302030405_1.jpg", "b") // 3355640321 sur 64 bits
	e.write(shots+"remote/999/screenshots/20260202030405_1.jpg", "c")
	e.write(shots+"remote/55/screenshots/20250202030405_1.png", "d")
	var got []string
	for _, s := range answerOf[[]games.Shot](e, "GET", "/api/screenshots") {
		got = append(got, s.App+":"+s.Game+":"+s.Taken.Format("2006-01"))
	}
	want := []string{"14412365435867496448:Rivages:2026-03", "999:Jeu retiré:2026-02", "620:Portal 2:2026-01", "55::2025-02"}
	if !slices.Equal(got, want) {
		t.Errorf("%q", got)
	}
}

func TestClipsVideo(t *testing.T) {
	e := setup(t)
	e.login()
	e.portal()
	sample := "../clips/testdata/fg_620_20260102_030405"
	clip := func(dir string) {
		items, _ := os.ReadDir(sample)
		for _, item := range items {
			raw, _ := os.ReadFile(filepath.Join(sample, item.Name()))
			e.write(dir+"/"+item.Name(), string(raw))
		}
	}
	records := steamDir + "userdata/7/gamerecordings/"
	clip(records + "clips/clip_620_20260102_030405/video/fg_620_20260102_030405")
	e.write(records+"clips/clip_620_20260102_030405/thumbnail.jpg", "x")
	clip(records + "video/bg_620_20260103_030405") // en arrière-plan : Steam l'effacera
	e.write(steamDir+"userdata/7/config/localconfig.vdf", "\"UserLocalConfigStore\"\n{\n\"BackgroundRecordPath\"\t\t\""+filepath.Join(e.home, "Films")+"\"\n}\n")
	clip("Films/clips/clip_99_20260104_030405/video/fg_99_20260104_030405")

	list := answerOf[[]games.Shot](e, "GET", "/api/screenshots")
	if len(list) != 2 || list[0].App != "99" || list[1].Game != "Portal 2" || !list[1].Video || list[1].Seconds != 6 || list[1].Thumb == "" || list[0].Thumb != "" {
		t.Fatalf("%+v", list)
	}
	target := "src=deck&path=" + url.QueryEscape(list[1].Path)
	w := e.do("GET", "/api/download?"+target, nil, nil)
	whole := w.Body.Bytes()
	if w.Code != 200 || string(whole[4:8]) != "ftyp" || w.Header().Get("Content-Length") != strconv.Itoa(len(whole)) || !strings.Contains(w.Header().Get("Content-Disposition"), "Portal%202%202026-01-0") {
		t.Fatal(w.Code, w.Header())
	}
	if w = e.do("GET", "/api/preview?"+target, nil, func(r *http.Request) { r.Header.Set("Range", "bytes=1000-1999") }); w.Code != 206 || w.Header().Get("Content-Type") != "video/mp4" || !bytes.Equal(w.Body.Bytes(), whole[1000:2000]) {
		t.Error(w.Code, w.Header())
	}
	w = e.do("GET", "/api/download?"+target+"&path="+url.QueryEscape(list[0].Path), nil, nil)
	z, err := zip.NewReader(bytes.NewReader(w.Body.Bytes()), int64(w.Body.Len()))
	if err != nil || len(z.File) != 2 || z.File[0].UncompressedSize64 != uint64(len(whole)) || !strings.HasPrefix(z.File[1].Name, "Steam 99 ") {
		t.Fatal(err, w.Code)
	}
	for _, p := range []string{"/etc/clips/clip_620_20260102_030405.mp4", strings.Replace(list[1].Path, "620", "621", 1), filepath.Join(filepath.Dir(list[1].Path), "../clips/clip_620_20260102_030405.mp4") + "/"} {
		if w := e.do("GET", "/api/download?src=deck&path="+url.QueryEscape(p), nil, nil); w.Code == 200 {
			t.Error(p)
		}
	}
	os.WriteFile(filepath.Join(e.home, "Films/clips/clip_99_20260104_030405/video/fg_99_20260104_030405/init-stream0.m4s"), []byte("abîmé"), 0o644)
	os.Chtimes(filepath.Join(e.home, "Films/clips/clip_99_20260104_030405/video/fg_99_20260104_030405"), time.Now(), time.Now())
	if w := e.do("GET", "/api/download?src=deck&path="+url.QueryEscape(list[0].Path), nil, nil); w.Code != 415 {
		t.Error("clip abîmé", w.Code)
	}
}

func TestJaquette(t *testing.T) {
	e := setup(t)
	e.login()
	e.portal()
	var asked map[string]any
	steamClient = func(api *API, q map[string]any) {
		raw, _ := json.Marshal(q)
		asked = nil
		json.Unmarshal(raw, &asked)
		if asked["action"] == "set_cover" {
			e.write(steamDir+"userdata/7/config/grid/620p.jpg", "x")
		}
		api.Steam.Answer(q["id"].(string), json.RawMessage("true"), "")
	}
	var picture bytes.Buffer
	jpeg.Encode(&picture, image.NewRGBA(image.Rect(0, 0, 60, 90)), nil)
	if w := e.do("PUT", "/api/games/steam-620/cover", picture.Bytes(), nil); w.Code != 200 {
		t.Fatal(w.Code, w.Body)
	}
	if data := asked["data"].(map[string]any); data["app"] != 620.0 || data["type"] != "jpg" || len(data["image"].(string)) < 100 {
		t.Error(asked)
	}
	list := answerOf[[]games.Game](e, "GET", "/api/games")
	if i := slices.IndexFunc(list, func(g games.Game) bool { return g.ID == "steam-620" }); list[i].Art == 0 {
		t.Error("la page ne verra pas la nouvelle image", list[i])
	}
	if w := e.do("DELETE", "/api/games/steam-620/cover", nil, nil); w.Code != 200 || asked["action"] != "clear_cover" {
		t.Error(w.Code, asked)
	}
	asked = nil
	if w := e.do("PUT", "/api/games/steam-620/cover", []byte("pas une image"), nil); w.Code != 415 || asked != nil {
		t.Error(w.Code, asked)
	}
	if w := e.do("PUT", "/api/games/steam-620/cover", make([]byte, maxCover+1), nil); w.Code != 413 {
		t.Error(w.Code)
	}
	// L'image se change seulement avec l'en-tête de protection.
	if w := e.do("PUT", "/api/games/steam-620/cover", picture.Bytes(), func(r *http.Request) { r.Header.Del(guardHeader) }); w.Code != 403 {
		t.Error(w.Code)
	}
}

func TestDoublons(t *testing.T) {
	e := setup(t)
	e.login()
	e.portal()
	big := strings.Repeat("a", 1<<20)
	one := e.write("Videos/film.mkv", big+"fin")
	two := e.write("Documents/copie.mkv", big+"fin")
	e.write("Documents/autre.mkv", big+"FIN")
	e.write("Documents/milieu.mkv", big[:500_000]+"b"+big[500_001:]+"fin") // même taille, début et fin
	e.write(".cache/film.mkv", big+"fin")
	e.write(steamDir+"steamapps/common/Portal 2/film.mkv", big+"fin")
	e.write("Games/prefixe/drive_c/film.mkv", big+"fin")
	// Jeux non Steam : leur dossier, ou leur seul programme s'il est dans un dossier commun.
	e.write("Games/Rivages/film.mkv", big+"fin")
	games := "\x00shortcuts\x00"
	for i, exe := range []string{e.write("Games/Rivages/r.exe", big+"fin"), e.write("Downloads/seul.exe", big+"fin")} {
		games += fmt.Sprintf("\x00%d\x00\x02appid\x00\x01\x02\x03%c\x01AppName\x00Jeu\x00\x01Exe\x00\"%s\"\x00\x08", i, 'a'+i, exe)
	}
	e.write(steamDir+"userdata/7/config/shortcuts.vdf", games+"\x08\x08")
	e.write("petit1.txt", "x")
	e.write("petit2.txt", "x")
	os.Link(one, filepath.Join(e.home, "Videos/meme.mkv"))
	target := "/api/duplicates?path=" + url.QueryEscape(e.home)
	if d := answerOf[usage.Duplicates](e, "GET", target); d.Known || d.Computing {
		t.Fatal("recherche lancée sans la demander", d)
	}
	d := answerOf[usage.Duplicates](e, "POST", target)
	for i := 0; d.Computing && i < 200; i++ {
		time.Sleep(20 * time.Millisecond)
		d = answerOf[usage.Duplicates](e, "GET", target)
	}
	if len(d.Groups) != 1 || len(d.Groups[0].Files) != 2 || d.Wasted != 1<<20+3 {
		t.Fatalf("%+v", d)
	}
	if found := []string{d.Groups[0].Files[0].Path, d.Groups[0].Files[1].Path}; !slices.Contains(found, two) {
		t.Error(found)
	}
	os.Remove(two)
	if d = answerOf[usage.Duplicates](e, "GET", target); len(d.Groups) != 0 || d.Wasted != 0 {
		t.Error("un fichier effacé reste compté", d)
	}
}

func TestContenuDArchive(t *testing.T) {
	e := setup(t)
	e.login()
	os.Mkdir(filepath.Join(e.home, "sortie"), 0o755)
	archive := e.write("jeu.zip", zipOf(t, item{name: "jeu/a/un.txt", text: "1"}, item{name: "jeu/a/b/deux.txt", text: "22"}, item{name: "jeu/trois.txt", text: "333"}, item{name: "../dehors.txt", text: "x"}))
	code, body := e.json("POST", "/api/archive", map[string]string{"path": archive})
	if code != 200 || len(body["entries"].([]any)) != 3 || body["more"] != false {
		t.Fatal(code, body)
	}
	j := e.job(jobs.Spec{Kind: "extract", Src: "deck", Paths: []string{archive}, Dst: "deck", Dir: filepath.Join(e.home, "sortie"), Base: "jeu", Only: []string{"jeu/a/b", "jeu/trois.txt"}})
	out := func(p string) string { return content(filepath.Join(e.home, "sortie/jeu", p)) }
	if j.State != "done" || j.Files != 2 || out("a/b/deux.txt") != "22" || out("trois.txt") != "333" || j.Only != nil {
		t.Fatalf("%+v", j)
	}
	if _, err := os.Stat(filepath.Join(e.home, "sortie/jeu/a/un.txt")); err == nil {
		t.Error("un fichier non choisi a été extrait")
	}
	for _, only := range []string{"../x", "autre/x", ""} {
		if code, _ := e.json("POST", "/api/jobs", map[string]any{"kind": "extract", "src": "deck", "dst": "deck", "dir": e.home, "paths": []string{archive}, "base": "jeu", "only": []string{only}}); code != 400 {
			t.Errorf("%q accepté : %d", only, code)
		}
	}
	if code, body := e.json("POST", "/api/archive", map[string]string{"path": e.write("faux.zip", "rien")}); code != 400 || body["error"] != "bad_archive" {
		t.Error(code, body)
	}
	if code, _ := e.json("POST", "/api/archive", map[string]string{"path": filepath.Join(e.settings, "deckdrop.json")}); code != 403 {
		t.Error("réglages lisibles", code)
	}
}

func TestComparerEtSynchroniser(t *testing.T) {
	e := setup(t)
	e.login()
	for name, text := range map[string]string{"a/neuf/un.txt": "un", "a/change.txt": "nouveau", "a/pareil.txt": "=", "a/ignore.txt": "non", "b/change.txt": "ancien", "b/pareil.txt": "=", "b/seul.txt": "reste"} {
		e.write(name, text)
	}
	a, b := filepath.Join(e.home, "a"), filepath.Join(e.home, "b")
	os.Symlink(a, filepath.Join(a, "boucle"))
	w := e.do("GET", "/api/tree?src=deck&path="+url.QueryEscape(a), nil, nil)
	lines := strings.Split(strings.TrimSpace(w.Body.String()), "\n")
	if len(lines) != 5 || !strings.Contains(lines[4], `"done":true`) || !strings.Contains(w.Body.String(), `["neuf/un.txt",2,`) {
		t.Fatal(w.Body)
	}
	spec := jobs.Spec{Kind: "sync", Src: "deck", Paths: []string{a}, Dst: "deck", Dir: b, Conflict: "replace", Only: []string{"neuf/un.txt", "change.txt"}}
	j := e.job(spec)
	if j.State != "done" || j.Files != 2 || content(filepath.Join(b, "neuf/un.txt")) != "un" || content(filepath.Join(b, "change.txt")) != "nouveau" || content(filepath.Join(b, "seul.txt")) != "reste" {
		t.Fatalf("%+v", j)
	}
	if _, err := os.Stat(filepath.Join(b, "ignore.txt")); err == nil {
		t.Error("fichier non choisi copié")
	}
	if _, err := os.Stat(filepath.Join(b, "a")); err == nil {
		t.Error("le dossier de départ a été recréé dans l'arrivée")
	}
	for name, change := range map[string]func(*jobs.Spec){
		"sans liste":            func(s *jobs.Spec) { s.Only = nil },
		"sans accord":           func(s *jobs.Spec) { s.Conflict = "" },
		"l'un dans l'autre":     func(s *jobs.Spec) { s.Dir = filepath.Join(a, "neuf") },
		"hors du dossier":       func(s *jobs.Spec) { s.Only = []string{"../x"} },
		"plusieurs dossiers":    func(s *jobs.Spec) { s.Paths = []string{a, b} },
		"liste pour une copie":  func(s *jobs.Spec) { s.Kind = "copy" },
		"arrivée dans réglages": func(s *jobs.Spec) { s.Dir = e.settings },
	} {
		s := spec
		change(&s)
		if code, _ := e.json("POST", "/api/jobs", s); code < 400 {
			t.Errorf("%s : %d", name, code)
		}
	}
}

func TestSauvegardesDeJeu(t *testing.T) {
	e := setup(t)
	e.login()
	e.portal()
	cloud := e.write(steamDir+"userdata/7/620/remote/partie.sav", "niveau 1")
	extra := e.write(steamDir+"steamapps/compatdata/620/pfx/drive_c/users/steamuser/Documents/My Games/Portal/options.ini", "son=1")
	e.write(steamDir+"steamapps/compatdata/620/pfx/drive_c/users/steamuser/AppData/Local/Temp/x", "x")
	type folder struct {
		Path, Kind string
		Chosen     bool
	}
	type look struct {
		Folders []folder
		Backups []struct {
			Name string
			Auto bool
		}
		Playing bool
	}
	const base = "/api/games/steam-620/saves"
	l := answerOf[look](e, "GET", base)
	if len(l.Folders) != 2 || l.Folders[0].Kind != "cloud" || l.Folders[1].Kind != "prefix" || !l.Folders[0].Chosen || !l.Folders[1].Chosen {
		t.Fatalf("%+v", l)
	}
	dirs := []string{l.Folders[0].Path, l.Folders[1].Path}
	code, body := e.json("POST", base, map[string]any{"folders": dirs})
	if code != 200 {
		t.Fatal(code, body)
	}
	name := body["name"].(string)
	os.WriteFile(cloud, []byte("niveau 2"), 0o644)
	e.write(steamDir+"userdata/7/620/remote/intrus.sav", "x")
	os.RemoveAll(filepath.Dir(extra))
	if code, body = e.json("POST", base+"/restore", map[string]string{"name": name}); code != 200 {
		t.Fatal(code, body)
	}
	if content(cloud) != "niveau 1" || content(extra) != "son=1" {
		t.Error("sauvegarde mal remise", content(cloud), content(extra))
	}
	if _, err := os.Stat(filepath.Join(filepath.Dir(cloud), "intrus.sav")); err == nil {
		t.Error("un fichier récent est resté mêlé à l'ancienne sauvegarde")
	}
	l = answerOf[look](e, "GET", base)
	if len(l.Backups) != 2 || l.Backups[0].Auto == l.Backups[1].Auto {
		t.Fatalf("la partie remplacée devait être mise de côté : %+v", l.Backups)
	}
	filepath.WalkDir(e.home, func(p string, _ fs.DirEntry, _ error) error {
		if strings.Contains(p, ".deckdrop-partiel-") {
			t.Error("reste :", p)
		}
		return nil
	})

	// Une archive abîmée ne touche à rien.
	raw := content(filepath.Join(e.home, "DeckDrop/Portal 2", name))
	e.write("DeckDrop/Portal 2/abimee.zip", strings.Replace(raw, raw[len(raw)/3:len(raw)/3+20], strings.Repeat("z", 20), 1))
	if code, body = e.json("POST", base+"/restore", map[string]string{"name": "abimee.zip"}); code == 200 || content(cloud) != "niveau 1" {
		t.Error(code, body, content(cloud))
	}
	// Un jeu lancé pendant l'extraction arrête tout avant l'échange.
	asked := 0
	late, err := saves.Open(e.settings, e.api.Files, func(uint32) bool { asked++; return asked > 1 })
	if err != nil {
		t.Fatal(err)
	}
	os.WriteFile(cloud, []byte("niveau 3"), 0o644)
	g, _ := e.api.Games.Get("steam-620")
	if err := late.Restore(t.Context(), g, name); err != saves.ErrPlaying || content(cloud) != "niveau 3" {
		t.Error("jeu lancé entre-temps", err, content(cloud))
	}
	// Un jeu en cours écrirait par-dessus.
	proc := filepath.Join(e.settings, "proc/42")
	os.MkdirAll(proc, 0o755)
	os.WriteFile(filepath.Join(proc, "cmdline"), []byte("reaper\x00SteamLaunch\x00AppId=620\x00--\x00x"), 0o644)
	if code, body = e.json("POST", base+"/restore", map[string]string{"name": name}); code != 409 || body["error"] != "playing" {
		t.Error(code, body)
	}
	if !answerOf[look](e, "GET", base).Playing {
		t.Error("jeu en cours non signalé")
	}
	for _, dir := range []string{e.home, e.settings, filepath.Join(e.home, steamDir, "steamapps/common/Portal 2"), filepath.Join(e.home, "DeckDrop")} {
		if code, _ := e.json("POST", base, map[string]any{"folders": []string{dir}}); code < 400 {
			t.Errorf("%s accepté comme dossier de sauvegarde", dir)
		}
	}
	for _, n := range []string{"../../.bashrc", "absente.zip", ""} {
		if code, _ := e.json("POST", base+"/restore", map[string]string{"name": n}); code < 400 {
			t.Errorf("%q restauré", n)
		}
	}
	e.write("libre/a.sav", "x")
	if code, _ := e.json("POST", base, map[string]any{"folders": []string{filepath.Join(e.home, "libre")}}); code != 200 {
		t.Fatal(code)
	}
	l = answerOf[look](e, "GET", base)
	if i := slices.IndexFunc(l.Folders, func(f folder) bool { return f.Kind == "home" && f.Chosen }); i < 0 || l.Folders[0].Chosen {
		t.Errorf("choix oublié : %+v", l.Folders)
	}
}
