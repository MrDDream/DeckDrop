package httpapi

import (
	"errors"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"deckdrop/internal/files"
	"deckdrop/internal/steam"
	"deckdrop/internal/vfs"
)

var errScriptsOff = errors.New("l'exécution de scripts est désactivée")

// mode change les droits d'éléments du Deck.
func (a *API) mode(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Paths   []string
		On, Off fs.FileMode
		Deep    bool
	}
	if !readMax(w, r, &body, 8<<20) {
		return
	}
	if len(body.Paths) == 0 || (body.On|body.Off)&^fs.ModePerm != 0 || body.On&body.Off != 0 {
		fail(w, http.StatusBadRequest, "bad_request", "demande illisible")
		return
	}
	failed, err := a.Files.Chmod(r.Context(), body.Paths, files.ModeChange{On: body.On, Off: body.Off, Deep: body.Deep})
	if err != nil {
		failWith(w, err)
		return
	}
	reply(w, map[string]int{"failed": failed})
}

/* Scripts */

// ScriptsAllowed : jamais sans mot de passe, même si l'option du plugin est restée active.
func (a *API) ScriptsAllowed() bool { return a.ScriptsOn() && a.Auth.Enabled() }

func (a *API) scripts(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !a.ScriptsAllowed() {
			failWith(w, errScriptsOff)
			return
		}
		next(w, r)
	}
}

func (a *API) scriptList(w http.ResponseWriter, _ *http.Request) { reply(w, a.Scripts.List()) }

func (a *API) scriptStart(w http.ResponseWriter, r *http.Request) {
	var body struct{ Path string }
	if !read(w, r, &body) {
		return
	}
	f, _, err := a.Files.OpenFile(body.Path) // un fichier ordinaire, hors des réglages
	if err != nil {
		failWith(w, err)
		return
	}
	path := f.Name()
	f.Close()
	id, err := a.Scripts.Start(path)
	if err != nil {
		failWith(w, err)
		return
	}
	reply(w, map[string]string{"id": id})
}

// scriptRead attend du nouveau quelques secondes, pour éviter des demandes répétées.
func (a *API) scriptRead(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	after, _ := strconv.ParseInt(query.Get("after"), 10, 64)
	s, err := a.Scripts.Wait(r.Context(), r.PathValue("id"), after, query.Get("secret") == "1", 15*time.Second)
	if err != nil {
		failWith(w, err)
		return
	}
	reply(w, s)
}

func (a *API) scriptInput(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Text   string
		Secret bool
	}
	if !readMax(w, r, &body, 4<<10) {
		return
	}
	if err := a.Scripts.Input(r.PathValue("id"), body.Text, body.Secret); err != nil {
		failWith(w, err)
		return
	}
	reply(w, map[string]bool{"ok": true})
}

func (a *API) scriptStop(w http.ResponseWriter, r *http.Request) {
	if err := a.Scripts.Stop(r.PathValue("id")); err != nil {
		failWith(w, err)
		return
	}
	reply(w, map[string]bool{"ok": true})
}

/* Ajout à Steam */

// launchable liste ce que Steam sait lancer ; seul un programme Windows passe par Proton.
var launchable = []string{".exe", ".sh", ".appimage", ".x86_64", ".x86"}

func (a *API) program(path string) (real string, windows bool, err error) {
	ext := strings.ToLower(filepath.Ext(path))
	if !slices.Contains(launchable, ext) {
		return "", false, vfs.ErrUnsupported
	}
	f, _, err := a.Files.OpenFile(path)
	if err != nil {
		return "", false, err
	}
	defer f.Close()
	return f.Name(), ext == ".exe", nil
}

// steamLook prépare la fenêtre d'ajout : versions de Proton, et jeu déjà présent.
func (a *API) steamLook(w http.ResponseWriter, r *http.Request) {
	path, windows, err := a.program(r.URL.Query().Get("path"))
	if err != nil {
		failWith(w, err)
		return
	}
	tools := []steam.Tool{}
	known, apps := a.Games.Shortcut(path)
	if windows {
		// Sans réponse, la fenêtre propose quand même l'ajout.
		if found, err := a.Steam.Tools(r.Context(), apps); err == nil {
			tools = found
		} else {
			log.Printf("versions de Proton : %v", err)
		}
	}
	reply(w, map[string]any{"windows": windows, "tools": tools, "known": known})
}

const maxOptions = 4096

// clean retire les caractères de contrôle : Steam attend une seule ligne.
func clean(s string) string {
	return strings.TrimSpace(strings.Map(func(c rune) rune {
		if c < ' ' || c == 0x7f {
			return -1
		}
		return c
	}, s))
}

func (a *API) steamAdd(w http.ResponseWriter, r *http.Request) {
	var body struct{ Path, Name, Options, Tool string }
	if !read(w, r, &body) {
		return
	}
	path, windows, err := a.program(body.Path)
	if err != nil {
		failWith(w, err)
		return
	}
	s := steam.Shortcut{Name: clean(body.Name), Exe: path, Dir: filepath.Dir(path), Options: clean(body.Options), Tool: clean(body.Tool)}
	if s.Name == "" || len(s.Name) > 255 || len(s.Options) > maxOptions || len(s.Tool) > 255 || strings.Contains(path, `"`) {
		fail(w, http.StatusBadRequest, "bad_name", "nom refusé")
		return
	}
	if !windows {
		s.Tool = ""
		if err := a.runnable(r, path); err != nil {
			failWith(w, err)
			return
		}
	}
	app, err := a.Steam.Add(r.Context(), s)
	if err != nil {
		failWith(w, err)
		return
	}
	a.Games.Invalidate()
	reply(w, map[string]uint32{"app": app})
}

// runnable donne à l'utilisateur le droit de lancer le fichier, s'il ne l'a pas.
func (a *API) runnable(r *http.Request, path string) error {
	info, err := os.Stat(path)
	if err != nil || info.Mode()&0o100 != 0 {
		return err
	}
	_, err = a.Files.Chmod(r.Context(), []string{path}, files.ModeChange{On: 0o100})
	return err
}

/* Options de lancement */

func (a *API) steamApp(w http.ResponseWriter, r *http.Request) (steam.App, bool) {
	g, ok := a.Games.Get(r.PathValue("id"))
	if !ok || g.App() == 0 {
		failWith(w, fs.ErrNotExist)
		return steam.App{}, false
	}
	return steam.App{ID: g.App(), Steam: g.Steam}, true
}

func (a *API) gameOptions(w http.ResponseWriter, r *http.Request) {
	app, ok := a.steamApp(w, r)
	if !ok {
		return
	}
	options, err := a.Steam.Options(r.Context(), app)
	if err != nil {
		failWith(w, err)
		return
	}
	reply(w, map[string]string{"options": options})
}

func (a *API) setGameOptions(w http.ResponseWriter, r *http.Request) {
	var body struct{ Options *string }
	if !read(w, r, &body) {
		return
	}
	if body.Options == nil || len(*body.Options) > maxOptions {
		fail(w, http.StatusBadRequest, "bad_request", "options refusées")
		return
	}
	app, ok := a.steamApp(w, r)
	if !ok {
		return
	}
	if err := a.Steam.SetOptions(r.Context(), app, clean(*body.Options)); err != nil {
		failWith(w, err)
		return
	}
	reply(w, map[string]bool{"ok": true})
}
