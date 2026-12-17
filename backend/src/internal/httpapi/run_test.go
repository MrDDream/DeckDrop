package httpapi

import (
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"deckdrop/internal/config"
)

func perm(t *testing.T, path string) os.FileMode {
	t.Helper()
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	return info.Mode().Perm()
}

func TestDroits(t *testing.T) {
	e := setup(t)
	e.login()
	run, text := e.write("jeu/lancer.sh", "x"), e.write("jeu/sous/notes.txt", "x")
	dir, outside := filepath.Join(e.home, "jeu"), e.write("dehors.txt", "x")
	os.Chmod(run, 0o744)
	os.Symlink(outside, filepath.Join(dir, "lien"))
	change := func(on, off os.FileMode, deep bool, paths ...string) int {
		code, _ := e.json("POST", "/api/mode", map[string]any{"paths": paths, "on": on, "off": off, "deep": deep})
		return code
	}
	if change(0o100, 0, false, text) != 200 || perm(t, text) != 0o744 || change(0, 0o100, false, text) != 200 || perm(t, text) != 0o644 {
		t.Fatal("un seul fichier", perm(t, text))
	}
	if change(0o011, 0o004, true, dir) != 200 {
		t.Fatal("dossier refusé")
	}
	if perm(t, run) != 0o751 || perm(t, text) != 0o640 || perm(t, filepath.Dir(text)) != 0o751 || perm(t, outside) != 0o644 {
		t.Fatal(perm(t, run), perm(t, text), perm(t, filepath.Dir(text)), perm(t, outside))
	}
	deep := e.write("jeu/sous/encore/outil.sh", "x")
	os.Chmod(deep, 0o755)
	// Retirer l'exécution laisse entrer dans les sous-dossiers.
	if change(0, 0o111, true, dir) != 200 || perm(t, run) != 0o640 || perm(t, deep) != 0o644 || perm(t, filepath.Dir(text))&0o100 == 0 {
		t.Fatal(perm(t, run), perm(t, filepath.Dir(text)))
	}
	os.Chmod(dir, 0o755)
	if change(0, 0o700, false, outside, e.home) != 403 || perm(t, outside) != 0o644 {
		t.Error("dossier protégé : tout doit être refusé avant de commencer")
	}
	if change(0, 0o700, true, e.settings) == 200 || change(0o4000, 0, false, outside) != 400 || change(0o100, 0o100, false, outside) != 400 {
		t.Error("demande dangereuse acceptée")
	}
}

func TestScriptsProteges(t *testing.T) {
	e := setup(t)
	e.login()
	path := e.write("outil.sh", "echo bonjour")
	start := func(p string) (int, map[string]any) {
		return e.json("POST", "/api/scripts", map[string]string{"path": p})
	}
	if code, body := start(path); code != 403 || body["error"] != "scripts_off" {
		t.Fatal("désactivé par défaut", code, body)
	}
	e.store.Update(func(d *config.Data) { d.Scripts = true })
	code, body := start(path)
	if code != 200 {
		t.Fatal(code, body)
	}
	id := body["id"].(string)
	var text string
	var at float64
	for range 50 {
		_, s := e.json("GET", fmt.Sprintf("/api/scripts/%s?after=%d", id, int(at)), nil)
		text, at = text+s["text"].(string), s["next"].(float64)
		if s["alive"] == false {
			break
		}
	}
	if !strings.Contains(text, "bonjour") {
		t.Fatal(text)
	}
	if code, _ = start(filepath.Join(e.settings, "x.sh")); code == 200 {
		t.Error("script lancé depuis les réglages")
	}
	if code, _ = start(e.write("a.txt", "x")); code != 400 {
		t.Error("texte lancé", code)
	}
	if err := e.auth.Disable(); err != nil {
		t.Fatal(err)
	}
	if code, _ = start(path); code != 403 {
		t.Error("lancé sans mot de passe", code)
	}
	if _, s := e.json("GET", "/api/session", nil); s["scripts"] != false {
		t.Error("annoncé comme possible")
	}
}

func TestAjoutSteam(t *testing.T) {
	e := setup(t)
	e.login()
	game, tool := e.write("Jeux/Mon jeu/Game.EXE", "MZ"), e.write("Jeux/outil.sh", "#!/bin/sh\n")
	var asked []map[string]any
	steamClient = func(api *API, q map[string]any) {
		raw, _ := json.Marshal(q)
		var question map[string]any
		json.Unmarshal(raw, &question)
		asked = append(asked, question)
		result := `{"app":3000000001}`
		if q["action"] == "tools" {
			result = `[{"id":"proton_experimental","name":"Proton Experimental"}]`
		}
		api.Steam.Answer(q["id"].(string), json.RawMessage(result), "")
	}
	code, body := e.json("GET", "/api/steam?path="+url.QueryEscape(game), nil)
	if code != 200 || body["windows"] != true || len(body["tools"].([]any)) != 1 || body["known"] != "" {
		t.Fatal(code, body)
	}
	code, body = e.json("POST", "/api/steam", map[string]string{"path": game, "name": " Mon jeu\n", "options": "-w", "tool": "proton_experimental"})
	if code != 200 || body["app"] != 3000000001.0 {
		t.Fatal(code, body)
	}
	data := asked[1]["data"].(map[string]any)
	if data["name"] != "Mon jeu" || data["exe"] != game || data["dir"] != filepath.Dir(game) || data["options"] != "-w" || data["tool"] != "proton_experimental" {
		t.Fatal(data)
	}
	if code, body = e.json("POST", "/api/steam", map[string]string{"path": tool, "name": "Outil", "tool": "proton"}); code != 200 || perm(t, tool) != 0o744 {
		t.Fatal(code, body, perm(t, tool))
	}
	if asked[2]["data"].(map[string]any)["tool"] != "" {
		t.Error("Proton pour un script Linux")
	}
	if code, _ = e.json("POST", "/api/steam", map[string]string{"path": e.write("a.txt", ""), "name": "x"}); code != 400 {
		t.Error(code)
	}
	if code, _ = e.json("POST", "/api/steam", map[string]string{"path": game, "name": ""}); code != 400 {
		t.Error(code)
	}
	steamClient = func(api *API, q map[string]any) { api.Steam.Answer(q["id"].(string), nil, "non") }
	if code, body = e.json("POST", "/api/steam", map[string]string{"path": game, "name": "x"}); code != 502 || body["error"] != "steam_failed" {
		t.Error(code, body)
	}
}

func TestOptionsDeLancement(t *testing.T) {
	e := setup(t)
	e.login()
	e.write(".local/share/Steam/steamapps/appmanifest_620.acf", "\"AppState\"\n{\n\"appid\" \"620\"\n\"name\" \"Portal 2\"\n\"installdir\" \"Portal 2\"\n}\n")
	e.write(".local/share/Steam/userdata/7/config/shortcuts.vdf", "\x00shortcuts\x00\x000\x00\x02appid\x00\x01\x02\x03\xc8\x01AppName\x00Rivages\x00\x01Exe\x00\"/home/deck/r.exe\"\x00\x08\x08\x08")
	var last map[string]any
	result := `{"options":"mangohud %command%"}`
	steamClient = func(api *API, q map[string]any) {
		raw, _ := json.Marshal(q)
		last = nil
		json.Unmarshal(raw, &last)
		api.Steam.Answer(q["id"].(string), json.RawMessage(result), "")
	}
	asked := func(action string, app float64, fromSteam bool) map[string]any {
		t.Helper()
		data, _ := last["data"].(map[string]any)
		if last["action"] != action || data["app"] != app || data["steam"] != fromSteam {
			t.Error(last)
		}
		return data
	}
	if code, body := e.json("GET", "/api/games/steam-620/options", nil); code != 200 || body["options"] != "mangohud %command%" {
		t.Fatal(code, body)
	}
	asked("options", 620, true)
	if code, _ := e.json("PUT", "/api/games/shortcut-3355640321/options", map[string]string{"options": " -w\n"}); code != 200 {
		t.Fatal(code)
	}
	if data := asked("set_options", 3355640321, false); data["options"] != "-w" {
		t.Error(data)
	}
	if code, _ := e.json("PUT", "/api/games/steam-620/options", map[string]string{"options": ""}); code != 200 || asked("set_options", 620, true)["options"] != "" {
		t.Error("effacer", code)
	}
	last = nil
	if code, _ := e.json("PUT", "/api/games/steam-9/options", map[string]string{"options": "x"}); code != 404 {
		t.Error("jeu inconnu", code)
	}
	if code, _ := e.json("PUT", "/api/games/steam-620/options", map[string]string{"options": strings.Repeat("a", maxOptions+1)}); code != 400 {
		t.Error("options trop longues", code)
	}
	if code, _ := e.json("PUT", "/api/games/steam-620/options", map[string]string{}); code != 400 || last != nil {
		t.Error("demande sans options", code, last)
	}
	result = `{}` // Steam ne dit rien : ne pas faire croire qu'il n'y a pas d'options
	if code, body := e.json("GET", "/api/games/steam-620/options", nil); code != 502 || body["error"] != "steam_failed" {
		t.Error(code, body)
	}
}
