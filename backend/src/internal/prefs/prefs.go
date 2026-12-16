// Package prefs garde sur le Deck les réglages de l'interface web, pour que tous les
// appareils les partagent.
package prefs

import (
	"bytes"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"sync"
)

const limit = 16 << 10

var ErrInvalid = errors.New("réglages invalides")

type Store struct {
	path string
	mu   sync.Mutex
	raw  json.RawMessage
}

func Open(dir string) (*Store, error) {
	s := &Store{path: filepath.Join(dir, "interface.json"), raw: json.RawMessage("{}")}
	raw, err := os.ReadFile(s.path)
	if errors.Is(err, fs.ErrNotExist) {
		return s, nil
	}
	if err != nil {
		return nil, err
	}
	// Un thème ou une langue perdus ne justifient pas d'empêcher le démarrage.
	if valid(raw) {
		s.raw = raw
	}
	return s, nil
}

func valid(raw []byte) bool {
	raw = bytes.TrimSpace(raw)
	return len(raw) <= limit && bytes.HasPrefix(raw, []byte("{")) && json.Valid(raw)
}

func (s *Store) Get() json.RawMessage {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.raw
}

// Set remplace les réglages. Leur contenu ne regarde que l'interface.
func (s *Store) Set(raw json.RawMessage) error {
	if !valid(raw) {
		return ErrInvalid
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		return err
	}
	if err := os.Rename(tmp, s.path); err != nil {
		return err
	}
	s.raw = bytes.Clone(raw)
	return nil
}
