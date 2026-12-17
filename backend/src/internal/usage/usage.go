// Package usage mesure ce qui prend de la place sur un volume du Deck.
package usage

import (
	"cmp"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"syscall"
	"time"

	"deckdrop/internal/files"
	"deckdrop/internal/games"
	"deckdrop/internal/vfs"
)

const (
	freshness = 15 * time.Minute
	biggest   = 200 // gros fichiers retenus
	shown     = 500 // lignes renvoyées
)

type Item struct {
	Name     string    `json:"name"`
	Path     string    `json:"path"`
	Dir      bool      `json:"dir"`
	Size     int64     `json:"size"`
	Files    int64     `json:"files,omitempty"`
	Modified time.Time `json:"modified,omitzero"`
}

// Leftover est un dossier gardé par Steam pour un jeu désinstallé.
type Leftover struct {
	Item
	App  string `json:"app"`
	Kind string `json:"kind"` // prefix ou shaders
}

type Report struct {
	Path      string     `json:"path"`
	Root      string     `json:"root"` // volume mesuré
	Computing bool       `json:"computing"`
	At        time.Time  `json:"at,omitzero"` // fin de la mesure
	Size      int64      `json:"size"`
	Files     int64      `json:"files"`
	Entries   []Item     `json:"entries"`
	Biggest   []Item     `json:"biggest"`
	Leftovers []Leftover `json:"leftovers"`
}

type weight struct{ size, files int64 }

// scan est la mesure d'un volume. Elle se consulte pendant qu'elle avance.
type scan struct {
	root    string
	mu      sync.Mutex
	dirs    map[string]weight // contenu complet, sous-dossiers compris
	biggest []Item
	end     time.Time // zéro tant que la mesure avance
}

type Analyzer struct {
	files   *files.Files
	library *games.Library
	mu      sync.Mutex
	scans   map[string]*scan
	hunt    *hunt // dernière recherche de doublons
}

func New(f *files.Files, l *games.Library) *Analyzer {
	return &Analyzer{files: f, library: l, scans: map[string]*scan{}}
}

// Look décrit un dossier. La mesure du volume se lance au besoin, ou si again est vrai.
func (a *Analyzer) Look(path string, again bool) (Report, error) {
	dir, err := a.files.ResolveDir(path)
	if err != nil {
		return Report{}, err
	}
	root := ""
	for _, r := range append(a.files.Volumes(), a.files.Home) {
		if vfs.Within(dir, r) && len(r) > len(root) {
			root = r
		}
	}
	if root == "" {
		return Report{}, vfs.ErrUnsupported
	}
	s := a.scan(root, again)

	items, err := os.ReadDir(dir)
	if err != nil {
		return Report{}, err
	}
	out := Report{Path: dir, Root: root, Entries: []Item{}, Biggest: []Item{}, Leftovers: []Leftover{}}
	s.mu.Lock()
	out.Computing, out.At = s.end.IsZero(), s.end
	for _, item := range items {
		full := filepath.Join(dir, item.Name())
		info, err := item.Info()
		if err != nil || a.files.Private(full) {
			continue
		}
		e := Item{Name: item.Name(), Path: full, Dir: item.IsDir(), Modified: info.ModTime()}
		if e.Dir {
			w := s.dirs[full]
			e.Size, e.Files = w.size, w.files
		} else {
			e.Size, e.Files = occupied(info), 1
		}
		out.Size += e.Size
		out.Files += e.Files
		out.Entries = append(out.Entries, e)
	}
	candidates := slices.Clone(s.biggest)
	s.mu.Unlock()

	sortItems(out.Entries)
	out.Entries = out.Entries[:min(len(out.Entries), shown)]
	sortItems(candidates)
	for _, e := range candidates {
		if !vfs.Within(e.Path, dir) {
			continue
		}
		if _, err := os.Lstat(e.Path); err == nil { // peut-être effacé depuis la mesure
			out.Biggest = append(out.Biggest, e)
		}
	}
	if dir == root {
		out.Leftovers = a.leftovers(s)
	}
	return out, nil
}

func (a *Analyzer) leftovers(s *scan) []Leftover {
	out := []Leftover{}
	for _, l := range a.library.Leftovers() {
		info, err := os.Lstat(l.Path)
		if err != nil || !vfs.Within(l.Path, s.root) {
			continue
		}
		s.mu.Lock()
		w, known := s.dirs[l.Path]
		s.mu.Unlock()
		if known && w.files == 0 {
			continue
		}
		out = append(out, Leftover{Item{filepath.Base(l.Path), l.Path, true, w.size, w.files, info.ModTime()}, l.ID, l.Kind})
	}
	slices.SortFunc(out, func(a, b Leftover) int { return cmp.Compare(b.Size, a.Size) })
	return out
}

func sortItems(list []Item) {
	slices.SortFunc(list, func(a, b Item) int {
		return cmp.Or(cmp.Compare(b.Size, a.Size), strings.Compare(a.Name, b.Name))
	})
}

func (a *Analyzer) scan(root string, again bool) *scan {
	a.mu.Lock()
	defer a.mu.Unlock()
	s := a.scans[root]
	if s != nil {
		s.mu.Lock()
		end := s.end
		s.mu.Unlock()
		if end.IsZero() || (!again && time.Since(end) < freshness) {
			return s
		}
	}
	s = &scan{root: root, dirs: map[string]weight{}}
	a.scans[root] = s
	go s.run(a.files)
	return s
}

// occupied est la place réellement prise sur le disque.
func occupied(info os.FileInfo) int64 {
	if st, ok := info.Sys().(*syscall.Stat_t); ok {
		return st.Blocks * 512
	}
	return info.Size()
}

func (s *scan) run(f *files.Files) {
	var dev uint64
	if info, err := os.Stat(s.root); err == nil {
		dev = uint64(info.Sys().(*syscall.Stat_t).Dev)
	}
	linked := map[uint64]bool{} // un fichier à plusieurs noms ne compte qu'une fois
	todo := []string{s.root}
	for len(todo) > 0 {
		dir := todo[len(todo)-1]
		todo = todo[:len(todo)-1]
		items, _ := os.ReadDir(dir)
		var own weight
		var large []Item
		for _, item := range items {
			full := filepath.Join(dir, item.Name())
			info, err := item.Info()
			if err != nil || f.Private(full) {
				continue
			}
			st, ok := info.Sys().(*syscall.Stat_t)
			if !ok || uint64(st.Dev) != dev {
				continue
			}
			if item.IsDir() {
				own.size += occupied(info)
				todo = append(todo, full)
				continue
			}
			if st.Nlink > 1 {
				if linked[st.Ino] {
					continue
				}
				linked[st.Ino] = true
			}
			size := occupied(info)
			own.size += size
			own.files++
			if info.Mode().IsRegular() && size >= 1<<20 {
				large = append(large, Item{Name: item.Name(), Path: full, Size: size, Files: 1, Modified: info.ModTime()})
			}
		}
		s.mu.Lock()
		for up := dir; ; up = filepath.Dir(up) {
			w := s.dirs[up]
			s.dirs[up] = weight{w.size + own.size, w.files + own.files}
			if up == s.root {
				break
			}
		}
		if s.biggest = append(s.biggest, large...); len(s.biggest) > 8*biggest {
			s.trim()
		}
		s.mu.Unlock()
	}
	s.mu.Lock()
	s.trim()
	s.end = time.Now()
	s.mu.Unlock()
}

func (s *scan) trim() {
	sortItems(s.biggest)
	s.biggest = slices.Clone(s.biggest[:min(len(s.biggest), biggest)])
}
