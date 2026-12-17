// Package favorites garde les emplacements favoris sur le Deck, pour les retrouver
// depuis tous les appareils.
package favorites

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"

	"deckdrop/internal/vfs"
)

const limit = 300

var ErrFull = errors.New("trop de favoris")

type Favorite struct {
	Source string `json:"src"`
	Path   string `json:"path"`
	Dir    bool   `json:"dir"`
	Name   string `json:"name,omitempty"` // nom affiché, celui d'un jeu par exemple
}

type Store struct {
	path string
	mu   sync.Mutex
	list []Favorite
}

func Open(dir string) (*Store, error) {
	s := &Store{path: filepath.Join(dir, "favoris.json"), list: []Favorite{}}
	raw, err := os.ReadFile(s.path)
	if errors.Is(err, fs.ErrNotExist) {
		return s, nil
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(raw, &s.list); err != nil {
		return nil, fmt.Errorf("favoris illisibles (%s) : %w", s.path, err)
	}
	return s, nil
}

func (s *Store) List() []Favorite {
	s.mu.Lock()
	defer s.mu.Unlock()
	return slices.Clone(s.list)
}

// Set ajoute ou retire un favori. Un favori déjà là garde sa place, seul son nom change.
func (s *Store) Set(f Favorite, on bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	next := slices.Clone(s.list)
	at := slices.IndexFunc(next, func(x Favorite) bool { return x.Source == f.Source && x.Path == f.Path })
	switch {
	case at >= 0 && on:
		next[at] = f
	case at >= 0:
		next = slices.Delete(next, at, at+1)
	case on && len(next) >= limit:
		return ErrFull
	case on:
		next = append(next, f)
	}
	return s.write(next)
}

// Move fait suivre les favoris d'un élément déplacé ou renommé, et de tout son contenu.
func (s *Store) Move(src, from, dst, to string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	next := []Favorite{}
	changed := false
	for _, f := range s.list {
		if f.Source == src && vfs.Within(f.Path, from) {
			f.Source, f.Path, changed = dst, to+strings.TrimPrefix(f.Path, from), true
		}
		if !slices.ContainsFunc(next, func(x Favorite) bool { return x.Source == f.Source && x.Path == f.Path }) {
			next = append(next, f)
		}
	}
	if !changed {
		return nil
	}
	return s.write(next)
}

// Forget retire les favoris d'un serveur supprimé.
func (s *Store) Forget(source string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.write(slices.DeleteFunc(slices.Clone(s.list), func(x Favorite) bool { return x.Source == source }))
}

func (s *Store) write(list []Favorite) error {
	raw, err := json.MarshalIndent(list, "", "  ")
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
