package usage

import (
	"cmp"
	"context"
	"crypto/sha256"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"syscall"
	"time"

	"deckdrop/internal/files"
	"deckdrop/internal/vfs"
)

const (
	smallest  = 1 << 20  // en dessous, il n'y a presque rien à gagner
	sample    = 64 << 10 // début et fin comparés avant de lire un fichier en entier
	maxGroups = 300
	// Une recherche que plus personne ne regarde s'arrête.
	attention = 30 * time.Second
)

// Twin est un des fichiers identiques d'un groupe.
type Twin struct {
	Path     string    `json:"path"`
	Modified time.Time `json:"modified"`
}

type Group struct {
	Size  int64  `json:"size"`
	Files []Twin `json:"files"`
}

type Duplicates struct {
	Path      string  `json:"path"`
	Computing bool    `json:"computing"`
	Known     bool    `json:"known"` // faux tant qu'aucune recherche n'a été lancée ici
	Seen      int     `json:"seen"`  // fichiers déjà regardés
	Read      int64   `json:"read"`
	ToRead    int64   `json:"to_read"`
	Wasted    int64   `json:"wasted"` // place prise par les exemplaires en trop
	Groups    []Group `json:"groups"`
	More      bool    `json:"more"`
}

// hunt est la recherche de doublons d'un dossier.
type hunt struct {
	mu     sync.Mutex
	state  Duplicates
	asked  time.Time
	cancel context.CancelFunc
}

// Duplicates cherche les fichiers identiques d'un dossier. start lance une recherche ; sans lui,
// la réponse décrit seulement celle en cours ou déjà faite.
func (a *Analyzer) Duplicates(path string, start bool) (Duplicates, error) {
	dir, err := a.files.ResolveDir(path)
	if err != nil {
		return Duplicates{}, err
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	h := a.hunt
	if h != nil {
		h.mu.Lock()
		same, busy := h.state.Path == dir, h.state.Computing
		h.mu.Unlock()
		if !same && !start {
			h = nil
		} else if start && (!same || !busy) {
			h.cancel()
			h = nil
		}
	}
	if h == nil {
		if !start {
			return Duplicates{Path: dir, Groups: []Group{}}, nil
		}
		ctx, cancel := context.WithCancel(context.Background())
		h = &hunt{cancel: cancel, asked: time.Now(), state: Duplicates{Path: dir, Known: true, Computing: true, Groups: []Group{}}}
		a.hunt = h
		go h.run(ctx, a.files, dir, a.avoided())
	}
	h.mu.Lock()
	h.asked = time.Now()
	out := h.state
	h.mu.Unlock()
	out.Groups = present(out.Groups)
	out.Wasted = 0
	for _, g := range out.Groups {
		out.Wasted += g.Size * int64(len(g.Files)-1)
	}
	return out, nil
}

// present retire ce qui a été effacé ou modifié depuis la recherche.
func present(groups []Group) []Group {
	out := []Group{}
	for _, g := range groups {
		files := []Twin{}
		for _, t := range g.Files {
			if info, err := os.Lstat(t.Path); err == nil && info.Mode().IsRegular() && info.Size() == g.Size && info.ModTime().Equal(t.Modified) {
				files = append(files, t)
			}
		}
		if len(files) > 1 {
			out = append(out, Group{g.Size, files})
		}
	}
	return out
}

// avoided liste les dossiers où un double est voulu : un jeu a besoin de tous ses fichiers.
func (a *Analyzer) avoided() []string {
	out := append(a.library.Libraries(), a.library.Needed()...)
	if root := a.files.SteamRoot(); root != "" {
		out = append(out, root)
	}
	return out
}

type file struct {
	Twin
	size int64
	ino  uint64
}

func (h *hunt) run(ctx context.Context, f *files.Files, root string, avoided []string) {
	defer h.set(func(s *Duplicates) { s.Computing = false })
	if slices.ContainsFunc(avoided, func(p string) bool { return vfs.Within(root, p) }) {
		return
	}
	var dev uint64
	if info, err := os.Stat(root); err == nil {
		dev = uint64(info.Sys().(*syscall.Stat_t).Dev)
	}
	sizes := map[int64][]file{}
	seen := 0
	for todo := []string{root}; len(todo) > 0; {
		dir := todo[len(todo)-1]
		todo = todo[:len(todo)-1]
		if h.idle(ctx) {
			return
		}
		items, _ := os.ReadDir(dir)
		for _, item := range items {
			full := filepath.Join(dir, item.Name())
			// Les dossiers cachés appartiennent aux programmes et à la corbeille.
			if strings.HasPrefix(item.Name(), ".") || f.Private(full) || slices.Contains(avoided, full) {
				continue
			}
			info, err := item.Info()
			if err != nil {
				continue
			}
			st, ok := info.Sys().(*syscall.Stat_t)
			if !ok || uint64(st.Dev) != dev {
				continue
			}
			if info.IsDir() {
				// Préfixe de Proton ou de Wine, ou dossier d'un jeu : tout y est nécessaire.
				if _, err := os.Lstat(filepath.Join(full, "drive_c")); err != nil {
					todo = append(todo, full)
				}
				continue
			}
			if !info.Mode().IsRegular() {
				continue
			}
			seen++
			if info.Size() >= smallest {
				x := file{Twin{full, info.ModTime()}, info.Size(), st.Ino}
				// Plusieurs noms d'un même fichier ne prennent la place que d'un seul.
				if !slices.ContainsFunc(sizes[x.size], func(o file) bool { return o.ino == x.ino }) {
					sizes[x.size] = append(sizes[x.size], x)
				}
			}
		}
		h.set(func(s *Duplicates) { s.Seen = seen })
	}

	var alike [][]file
	for _, list := range sizes {
		if len(list) < 2 {
			continue
		}
		if h.idle(ctx) {
			return
		}
		for _, group := range by(list, ends) {
			alike = append(alike, group)
			h.set(func(s *Duplicates) { s.ToRead += group[0].size * int64(len(group)) })
		}
	}
	// Les plus gros d'abord : ce sont eux qui comptent, si la recherche est arrêtée.
	slices.SortFunc(alike, func(a, b []file) int { return cmp.Compare(b[0].size, a[0].size) })
	for _, list := range alike {
		for _, group := range by(list, func(x file) (string, bool) { return h.whole(ctx, x) }) {
			twins := []Twin{}
			for _, x := range group {
				twins = append(twins, x.Twin)
			}
			slices.SortFunc(twins, func(a, b Twin) int { return cmp.Or(a.Modified.Compare(b.Modified), strings.Compare(a.Path, b.Path)) })
			full := false
			h.set(func(s *Duplicates) {
				if full = len(s.Groups) == maxGroups; full {
					s.More = true
					return
				}
				s.Groups = append(s.Groups[:len(s.Groups):len(s.Groups)], Group{group[0].size, twins})
				slices.SortStableFunc(s.Groups, func(a, b Group) int {
					return cmp.Compare(b.Size*int64(len(b.Files)-1), a.Size*int64(len(a.Files)-1))
				})
			})
			if full {
				return
			}
		}
		if h.idle(ctx) {
			return
		}
	}
}

func (h *hunt) set(change func(*Duplicates)) {
	h.mu.Lock()
	defer h.mu.Unlock()
	change(&h.state)
}

// idle arrête la recherche annulée, ou que personne ne regarde plus.
func (h *hunt) idle(ctx context.Context) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	if ctx.Err() == nil && time.Since(h.asked) < attention {
		return false
	}
	h.state.Known = false // à refaire entièrement
	h.state.Groups = []Group{}
	return true
}

// by regroupe les fichiers de même empreinte et laisse de côté ceux qui sont seuls.
func by(list []file, mark func(file) (string, bool)) [][]file {
	marks := map[string][]file{}
	for _, x := range list {
		if m, ok := mark(x); ok {
			marks[m] = append(marks[m], x)
		}
	}
	var out [][]file
	for _, group := range marks {
		if len(group) > 1 {
			out = append(out, group)
		}
	}
	return out
}

func open(x file) (*os.File, bool) {
	in, err := os.OpenFile(x.Path, os.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0)
	return in, err == nil
}

// ends est l'empreinte du début et de la fin : elle écarte vite presque tous les faux doubles.
func ends(x file) (string, bool) {
	in, ok := open(x)
	if !ok {
		return "", false
	}
	defer in.Close()
	data := make([]byte, 2*sample)
	if _, err := in.ReadAt(data[:sample], 0); err != nil {
		return "", false
	}
	if _, err := in.ReadAt(data[sample:], x.size-sample); err != nil && err != io.EOF {
		return "", false
	}
	sum := sha256.Sum256(data)
	return string(sum[:]), true
}

// whole est l'empreinte du fichier entier.
func (h *hunt) whole(ctx context.Context, x file) (string, bool) {
	in, ok := open(x)
	if !ok {
		return "", false
	}
	defer in.Close()
	sum, buffer := sha256.New(), make([]byte, 1<<20)
	var size int64
	for {
		n, err := in.Read(buffer)
		sum.Write(buffer[:n])
		size += int64(n)
		h.set(func(s *Duplicates) { s.Read += int64(n) })
		if err == io.EOF {
			return string(sum.Sum(nil)), size == x.size
		}
		if err != nil || h.idle(ctx) {
			return "", false
		}
	}
}
