package games

import (
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// Get retrouve un jeu de la bibliothèque.
func (l *Library) Get(id string) (Game, bool) {
	for _, g := range l.List() {
		if g.ID == id {
			return g, true
		}
	}
	return Game{}, false
}

// App est le numéro Steam du jeu.
func (g Game) App() uint32 {
	n, _ := strconv.ParseUint(g.ID[strings.LastIndexByte(g.ID, '-')+1:], 10, 32)
	return uint32(n)
}

// Shortcut cherche le jeu non Steam qui lance déjà exe. apps contient quelques jeux connus,
// pour interroger Steam sur ses outils de compatibilité.
func (l *Library) Shortcut(exe string) (name string, apps []uint32) {
	apps = []uint32{}
	root := l.files.SteamRoot()
	if root == "" {
		return "", apps
	}
	users, _ := filepath.Glob(filepath.Join(root, "userdata/[0-9]*/config/shortcuts.vdf"))
	for _, u := range users {
		raw, err := os.ReadFile(u)
		if err != nil {
			continue
		}
		n, err := parseBinary(raw)
		if err != nil {
			continue
		}
		list := n.child("shortcuts")
		for _, k := range list.order {
			v := list.children[k].values
			if path, _ := command(v["exe"]); path == exe {
				name = v["appname"]
			}
			if id, err := strconv.ParseUint(v["appid"], 10, 32); err == nil && len(apps) < 5 {
				apps = append(apps, uint32(id))
			}
		}
	}
	for _, g := range l.List() {
		if len(apps) >= 10 {
			break
		}
		digits, steam := strings.CutPrefix(g.ID, "steam-")
		if id, err := strconv.ParseUint(digits, 10, 32); steam && err == nil {
			apps = append(apps, uint32(id))
		}
	}
	return name, apps
}
