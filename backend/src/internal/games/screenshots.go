package games

import (
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Shot est une capture d'écran ou une vidéo prise avec Steam.
type Shot struct {
	Name  string    `json:"name"`
	Path  string    `json:"path"`
	Size  int64     `json:"size"`
	Taken time.Time `json:"taken"`
	App   string    `json:"app"`
	Game  string    `json:"game,omitempty"` // inconnu pour certains jeux désinstallés

	Video   bool    `json:"video,omitempty"`
	Seconds float64 `json:"seconds,omitempty"`
	Thumb   string  `json:"thumb,omitempty"` // image faite par Steam pour la vidéo
}

// longID est le numéro sur 64 bits que Steam donne à un raccourci non Steam.
func longID(app uint32) uint64 { return uint64(app)<<32 | 0x02000000 }

// names donne le nom des jeux par numéro, y compris celui de jeux retirés que Steam retient.
func (l *Library) names() map[string]string {
	names := map[string]string{}
	for _, g := range l.List() {
		id := g.ID[strings.LastIndexByte(g.ID, '-')+1:]
		if app, err := strconv.ParseUint(id, 10, 32); err == nil && !g.Steam {
			names[strconv.FormatUint(longID(uint32(app)), 10)] = g.Name
		}
		names[id] = g.Name
	}
	lists, _ := filepath.Glob(filepath.Join(l.files.SteamRoot(), "userdata/[0-9]*/760/screenshots.vdf"))
	for _, list := range lists {
		raw, err := os.ReadFile(list)
		if err != nil {
			continue
		}
		if n, err := parseText(string(raw)); err == nil {
			for id, name := range n.child("screenshots").child("shortcutnames").values {
				if names[id] == "" {
					names[id] = name
				}
			}
		}
	}
	return names
}

// Screenshots réunit les captures et les vidéos de tous les jeux, les plus récentes d'abord.
func (l *Library) Screenshots() []Shot {
	out := []Shot{}
	root := l.files.SteamRoot()
	if root == "" {
		return out
	}
	names := l.names()
	out = append(out, l.clipShots(names)...)
	users, _ := filepath.Glob(filepath.Join(root, "userdata/[0-9]*/760"))
	for _, u := range users {
		folders, _ := filepath.Glob(filepath.Join(u, "remote/[0-9]*/screenshots"))
		for _, f := range folders {
			dir, err := l.files.ResolveDir(f)
			if err != nil {
				continue
			}
			id := filepath.Base(filepath.Dir(f))
			items, _ := os.ReadDir(dir)
			for _, item := range items {
				if !item.Type().IsRegular() || !slices.Contains([]string{".jpg", ".jpeg", ".png"}, strings.ToLower(filepath.Ext(item.Name()))) {
					continue
				}
				if info, err := item.Info(); err == nil {
					out = append(out, Shot{Name: item.Name(), Path: filepath.Join(dir, item.Name()), Size: info.Size(), Taken: taken(item.Name(), info.ModTime()), App: id, Game: names[id]})
				}
			}
		}
	}
	slices.SortStableFunc(out, func(a, b Shot) int { return b.Taken.Compare(a.Taken) })
	return out
}

// taken lit la date dans le nom, « 20261217143000_1.jpg » : celle du fichier change à la copie.
func taken(name string, modified time.Time) time.Time {
	const form = "20060102150405"
	if len(name) > len(form) {
		if at, err := time.ParseInLocation(form, name[:len(form)], time.Local); err == nil {
			return at
		}
	}
	return modified
}
