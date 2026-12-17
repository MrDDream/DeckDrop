// Package running reconnaît les jeux que Steam a lancés, d'après les programmes en cours.
package running

import (
	"bytes"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"sync"
	"time"
)

const freshness = 5 * time.Second

// Steam lance chaque jeu, Steam ou non, par « reaper SteamLaunch AppId=<numéro> -- … ».
var mark = []byte("SteamLaunch")

type Games struct {
	root string // /proc, sauf pendant les tests

	mu   sync.Mutex
	at   time.Time
	apps []uint32
}

func New(root string) *Games { return &Games{root: root} }

// List renvoie les numéros Steam des jeux en cours. La réponse est gardée quelques secondes.
func (g *Games) List() []uint32 {
	g.mu.Lock()
	defer g.mu.Unlock()
	if !g.at.IsZero() && time.Since(g.at) < freshness {
		return slices.Clone(g.apps)
	}
	g.apps, g.at = scan(g.root), time.Now()
	return slices.Clone(g.apps)
}

// Any indique si un jeu tourne.
func (g *Games) Any() bool { return len(g.List()) > 0 }

// Has cherche un jeu précis, sans se fier à une réponse gardée.
func (g *Games) Has(app uint32) bool { return slices.Contains(scan(g.root), app) }

func scan(root string) []uint32 {
	var out []uint32
	list, _ := filepath.Glob(filepath.Join(root, "[0-9]*", "cmdline"))
	for _, p := range list {
		raw, err := os.ReadFile(p)
		if err != nil || !bytes.Contains(raw, mark) {
			continue
		}
		words := bytes.Split(raw, []byte{0})
		at := slices.IndexFunc(words, func(w []byte) bool { return bytes.Equal(w, mark) })
		if at < 0 || at+1 >= len(words) {
			continue
		}
		digits, ok := bytes.CutPrefix(words[at+1], []byte("AppId="))
		if id, err := strconv.ParseUint(string(digits), 10, 32); ok && err == nil && !slices.Contains(out, uint32(id)) {
			out = append(out, uint32(id))
		}
	}
	return out
}
