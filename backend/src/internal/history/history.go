// Package history garde la trace des derniers transferts, même après un redémarrage.
package history

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"time"
)

const (
	limit     = 1000
	maxText   = 1024
	maxErrors = 5
)

var ErrInvalid = errors.New("transfert invalide")

type Entry struct {
	Kind   string    `json:"kind"`  // copy, move, trash, delete, extract, compress, sync ou upload
	Name   string    `json:"name"`  // premier élément
	Count  int       `json:"count"` // nombre d'éléments choisis
	Src    string    `json:"src"`
	Dst    string    `json:"dst,omitempty"`
	Dir    string    `json:"dir,omitempty"`
	State  string    `json:"state"` // done, partial, failed ou cancelled
	Files  int64     `json:"files"`
	Bytes  int64     `json:"bytes"`
	Millis int64     `json:"millis"`
	Ended  time.Time `json:"ended"`
	Errors []string  `json:"errors,omitempty"`
}

type Store struct {
	path string
	mu   sync.Mutex
	list []Entry // du plus récent au plus ancien
}

func Open(dir string) *Store {
	s := &Store{path: filepath.Join(dir, "historique.json"), list: []Entry{}}
	raw, err := os.ReadFile(s.path)
	if err == nil && json.Unmarshal(raw, &s.list) != nil {
		s.list = []Entry{} // simple confort : repartir de zéro vaut mieux que ne pas démarrer
	}
	return s
}

func (s *Store) List() []Entry {
	s.mu.Lock()
	defer s.mu.Unlock()
	return slices.Clone(s.list)
}

func (s *Store) Add(e Entry) error {
	if !slices.Contains([]string{"copy", "move", "trash", "delete", "extract", "compress", "sync", "upload"}, e.Kind) ||
		!slices.Contains([]string{"done", "partial", "failed", "cancelled"}, e.State) ||
		e.Files < 0 || e.Bytes < 0 || e.Millis < 0 || e.Count < 0 {
		return ErrInvalid
	}
	for _, t := range []*string{&e.Name, &e.Src, &e.Dst, &e.Dir} {
		*t = short(*t)
	}
	e.Errors = slices.Clone(e.Errors[:min(len(e.Errors), maxErrors)])
	for i := range e.Errors {
		e.Errors[i] = short(e.Errors[i])
	}
	e.Ended = time.Now()
	s.mu.Lock()
	defer s.mu.Unlock()
	next := append([]Entry{e}, s.list...)
	return s.write(next[:min(len(next), limit)])
}

func (s *Store) Clear() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.write([]Entry{})
}

func short(t string) string {
	if len(t) > maxText {
		return string([]rune(t)[:maxText/4]) + "…"
	}
	return t
}

func (s *Store) write(list []Entry) error {
	raw, err := json.Marshal(list)
	if err != nil {
		return err
	}
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		return err
	}
	if err := os.Rename(tmp, s.path); err != nil {
		return err
	}
	s.list = list
	return nil
}
