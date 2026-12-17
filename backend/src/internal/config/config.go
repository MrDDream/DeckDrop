// Package config conserve les réglages de DeckDrop dans un fichier JSON privé.
package config

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sync"
	"time"
)

const DefaultPort = 8787

// Session est un navigateur connecté. Seule l'empreinte du jeton est gardée.
type Session struct {
	Hash  string    `json:"hash"`
	Agent string    `json:"agent"`
	Seen  time.Time `json:"seen"`
}

type Data struct {
	Port        int  `json:"port"`
	Enabled     bool `json:"enabled"`
	AuthEnabled bool `json:"auth_enabled"`
	// Autostart rend DeckDrop accessible dès l'allumage du Deck.
	Autostart bool `json:"autostart,omitempty"`
	// Boot reconnaît un nouvel allumage d'une simple relance du plugin.
	Boot string `json:"boot,omitempty"`
	// InBrowser laisse chaque navigateur garder ses favoris, réglages et serveurs.
	InBrowser bool `json:"in_browser,omitempty"`
	// Scripts autorise l'exécution de scripts depuis la page, si le mot de passe est actif.
	Scripts bool `json:"scripts,omitempty"`
	// TrashDays vide la corbeille de ce qui y est depuis plus longtemps. 0 : jamais.
	TrashDays int `json:"trash_days,omitempty"`
	// Speed limite les échanges avec le réseau, en Mo/s. 0 : sans limite.
	Speed int `json:"speed,omitempty"`
	// SpeedGame n'applique cette limite que pendant un jeu.
	SpeedGame    bool      `json:"speed_game,omitempty"`
	PasswordSalt []byte    `json:"password_salt,omitempty"`
	PasswordHash []byte    `json:"password_hash,omitempty"`
	Sessions     []Session `json:"sessions,omitempty"`
}

type Store struct {
	mu   sync.Mutex
	path string
	data Data
}

// Open lit les réglages. Un fichier illisible est une erreur : repartir des
// valeurs par défaut effacerait silencieusement le mot de passe.
func Open(dir string) (*Store, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	s := &Store{
		path: filepath.Join(dir, "deckdrop.json"),
		data: Data{Port: DefaultPort, AuthEnabled: true},
	}
	raw, err := os.ReadFile(s.path)
	if errors.Is(err, fs.ErrNotExist) {
		return s, nil
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(raw, &s.data); err != nil {
		return nil, fmt.Errorf("réglages illisibles (%s) : %w", s.path, err)
	}
	return s, nil
}

// Get renvoie une copie indépendante des réglages.
func (s *Store) Get() Data {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.data.clone()
}

// Update applique change puis enregistre. En cas d'échec, rien n'est modifié.
func (s *Store) Update(change func(*Data)) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	next := s.data.clone()
	change(&next)
	raw, err := json.MarshalIndent(next, "", "  ")
	if err != nil {
		return err
	}
	if err := writeAtomic(s.path, raw); err != nil {
		return err
	}
	s.data = next
	return nil
}

// Booted applique le choix de démarrage si le Deck vient d'être allumé. Une relance du
// plugin, une mise à jour par exemple, garde l'état en cours.
func (s *Store) Booted(id string) error {
	d := s.Get()
	if id == "" || d.Boot == id {
		return nil
	}
	return s.Update(func(d *Data) {
		if d.Boot != "" {
			d.Enabled = d.Autostart
		}
		d.Boot = id
	})
}

func (d Data) clone() Data {
	d.Sessions = append([]Session(nil), d.Sessions...)
	return d
}

func writeAtomic(path string, raw []byte) error {
	f, err := os.CreateTemp(filepath.Dir(path), ".deckdrop-*") // créé en 0600
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if _, err = f.Write(raw); err == nil {
		err = f.Sync()
	}
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return os.Rename(f.Name(), path)
}
