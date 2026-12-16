package jobs

import (
	"bytes"
	"cmp"
	"encoding/json"
	"log"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

// line est une ligne du journal d'un travail. Un seul groupe de champs est rempli.
type line struct {
	Spec    *Spec     `json:"spec,omitempty"`
	Created time.Time `json:"created,omitzero"`
	Paused  *bool     `json:"paused,omitempty"`
	Ended   bool      `json:"ended,omitempty"`

	Item   string `json:"item,omitempty"` // élément choisi…
	Target string `json:"target,omitempty"`
	Over   bool   `json:"over,omitempty"` // … entièrement traité
	Files  int64  `json:"files,omitempty"`
	Bytes  int64  `json:"bytes,omitempty"`

	Begin   string `json:"begin,omitempty"` // fichier d'arrivée
	Partial string `json:"partial,omitempty"`
	Saved   string `json:"saved,omitempty"` // position garantie d'un gros fichier
	At      int64  `json:"at,omitempty"`
	Done    string `json:"done,omitempty"`
	Sync    int    `json:"sync,omitempty"` // les n premiers fichiers terminés sont écrits pour de bon
}

type item struct {
	target       string
	over         bool
	files, bytes int64
}

// journal retient ce qu'un travail a déjà fait, pour le reprendre après un arrêt de
// DeckDrop ou réessayer ses échecs sans rien refaire ni écraser.
type journal struct {
	mu    sync.Mutex
	file  *os.File // nil : gardé en mémoire seulement
	path  string
	items map[string]item
	begun map[string]string // fichier d'arrivée → nom de son fichier partiel
	saved map[string]int64
	done  []string
	safe  map[string]bool
	sync  int
	last  time.Time
}

func newJournal() *journal {
	return &journal{items: map[string]item{}, begun: map[string]string{}, saved: map[string]int64{}, safe: map[string]bool{}, last: time.Now()}
}

func (l *journal) create(dir, id string) {
	if dir == "" {
		return
	}
	l.path = filepath.Join(dir, id+".jsonl")
	var err error
	if l.file, err = os.OpenFile(l.path, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600); err != nil {
		log.Printf("journal des transferts : %v", err)
	}
}

func (l *journal) add(x line) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.apply(x)
	if l.file == nil {
		return
	}
	raw, _ := json.Marshal(x)
	if _, err := l.file.Write(append(raw, '\n')); err != nil {
		log.Printf("journal des transferts : %v", err)
	}
	if x.Spec != nil || x.Sync > 0 || x.Over || x.Saved != "" {
		_ = l.file.Sync()
	}
}

// apply suppose le verrou détenu.
func (l *journal) apply(x line) {
	switch {
	case x.Item != "":
		i := l.items[x.Item]
		if x.Target != "" {
			i.target = x.Target
		}
		if x.Over {
			i.over, i.files, i.bytes = true, x.Files, x.Bytes
		}
		l.items[x.Item] = i
	case x.Begin != "":
		if l.begun[x.Begin] != x.Partial {
			delete(l.saved, x.Begin)
		}
		l.begun[x.Begin] = x.Partial
	case x.Saved != "":
		l.saved[x.Saved] = x.At
	case x.Done != "":
		l.done = append(l.done, x.Done)
	case x.Sync > 0:
		for _, p := range l.done[l.sync:min(x.Sync, len(l.done))] {
			l.safe[p] = true
		}
		l.sync = x.Sync
	}
}

func (l *journal) item(p string) item {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.items[p]
}

// known dit si ce fichier d'arrivée vient de ce travail, et s'il est sûrement complet.
func (l *journal) known(to string) (mine, safe bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	_, mine = l.begun[to]
	return mine, l.safe[to]
}

func (l *journal) position(to string) int64 {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.saved[to]
}

// finished renvoie le nombre de fichiers terminés, et depuis quand rien n'a été garanti.
func (l *journal) finished() (int, time.Duration) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if len(l.done) == l.sync {
		l.last = time.Now()
	}
	return len(l.done), time.Since(l.last)
}

// partials renvoie les fichiers partiels qui peuvent rester, par fichier d'arrivée.
func (l *journal) partials() map[string]string {
	l.mu.Lock()
	defer l.mu.Unlock()
	out := maps.Clone(l.begun)
	for _, p := range l.done {
		delete(out, p)
	}
	return out
}

func (l *journal) remove() {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.file != nil {
		l.file.Close()
		l.file = nil
	}
	if l.path != "" {
		_ = os.Remove(l.path)
	}
}

// Saved est un travail retrouvé au démarrage.
type Saved struct {
	Spec    Spec
	id      string
	created time.Time
	paused  bool
	ended   bool
	log     *journal
}

// Load lit les travaux qu'un arrêt de DeckDrop a interrompus.
func Load(dir string) []Saved {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		log.Printf("journal des transferts : %v", err)
	}
	found, _ := filepath.Glob(filepath.Join(dir, "*.jsonl"))
	out := []Saved{}
	for _, p := range found {
		raw, err := os.ReadFile(p)
		if err != nil {
			continue
		}
		s := Saved{id: strings.TrimSuffix(filepath.Base(p), ".jsonl"), log: newJournal()}
		known := false
		for text := range bytes.Lines(raw) {
			var x line
			if !bytes.HasSuffix(text, []byte("\n")) || json.Unmarshal(text, &x) != nil {
				continue // ligne coupée par l'arrêt
			}
			if x.Spec != nil {
				s.Spec, s.created, known = *x.Spec, x.Created, true
			}
			if x.Paused != nil {
				s.paused = *x.Paused
			}
			s.ended = x.Ended // une ligne après la fin : un nouvel essai avait commencé
			s.log.apply(x)
		}
		s.log.path = p
		if !known || len(s.Spec.Paths) == 0 {
			_ = os.Remove(p)
			continue
		}
		// La fin du fichier peut être une ligne incomplète : la suite s'écrit à part.
		if len(raw) > 0 && raw[len(raw)-1] != '\n' {
			_ = os.Truncate(p, int64(bytes.LastIndexByte(raw, '\n')+1))
		}
		out = append(out, s)
	}
	slices.SortFunc(out, func(a, b Saved) int { return cmp.Or(a.created.Compare(b.created), strings.Compare(a.id, b.id)) })
	return out
}
