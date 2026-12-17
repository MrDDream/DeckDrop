package games

import (
	"os"
	"path/filepath"
	"regexp"
	"strconv"
)

// Leftover est un dossier que Steam a gardé pour un jeu qui n'est plus installé.
type Leftover struct {
	ID   string // numéro du jeu
	Kind string // prefix ou shaders
	Path string
}

var manifestName = regexp.MustCompile(`^appmanifest_(\d+)\.acf$`)

// Leftovers cherche ces dossiers. Au moindre doute sur un jeu, son dossier n'est pas cité :
// un préfixe contient souvent des sauvegardes.
func (l *Library) Leftovers() []Leftover {
	root := l.files.SteamRoot()
	if root == "" {
		return nil
	}
	installed := map[string]bool{"0": true}
	// Steam note aussi ici les jeux d'une carte SD absente.
	if raw, err := os.ReadFile(filepath.Join(root, "steamapps/libraryfolders.vdf")); err == nil {
		if n, err := parseText(string(raw)); err == nil {
			for _, library := range n.child("libraryfolders").children {
				for id := range library.child("apps").values {
					installed[id] = true
				}
			}
		}
	}
	libraries := l.Libraries()
	for _, lib := range libraries {
		entries, _ := os.ReadDir(lib)
		for _, e := range entries {
			if m := manifestName.FindStringSubmatch(e.Name()); m != nil {
				installed[m[1]] = true
			}
		}
	}
	// Les jeux non Steam ont un grand numéro, inscrit seulement dans leurs raccourcis.
	readable := true
	users, _ := filepath.Glob(filepath.Join(root, "userdata/[0-9]*"))
	for _, u := range users {
		raw, err := os.ReadFile(filepath.Join(u, "config/shortcuts.vdf"))
		if os.IsNotExist(err) {
			continue
		}
		n, parseErr := parseBinary(raw)
		if err != nil || parseErr != nil {
			readable = false
			continue
		}
		for _, s := range n.child("shortcuts").children {
			installed[s.values["appid"]] = true
		}
	}
	var out []Leftover
	for _, lib := range libraries {
		for _, where := range []struct{ kind, dir string }{{"prefix", "compatdata"}, {"shaders", "shadercache"}} {
			entries, _ := os.ReadDir(filepath.Join(lib, where.dir))
			for _, e := range entries {
				id, err := strconv.ParseUint(e.Name(), 10, 32)
				if err != nil || !e.IsDir() || installed[e.Name()] || (id >= 1<<31 && !readable) {
					continue
				}
				out = append(out, Leftover{e.Name(), where.kind, filepath.Join(lib, where.dir, e.Name())})
			}
		}
	}
	return out
}
