package remote

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
)

// sealer chiffre une connexion pour la confier à un navigateur. La clé ne quitte pas
// le Deck : la page garde le paquet sans pouvoir lire le mot de passe qu'il contient.
type sealer struct{ gcm cipher.AEAD }

var sealLabel = []byte("deckdrop-connexion-1")

func openSealer(dir string) (*sealer, error) {
	file := filepath.Join(dir, "cle-navigateurs")
	key, err := os.ReadFile(file)
	if errors.Is(err, fs.ErrNotExist) {
		key = make([]byte, 32)
		rand.Read(key)
		err = os.WriteFile(file, key, 0o600)
	}
	if err != nil {
		return nil, err
	}
	if len(key) != 32 {
		return nil, fmt.Errorf("clé illisible (%s)", file)
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCMWithRandomNonce(block)
	if err != nil {
		return nil, err
	}
	return &sealer{gcm}, nil
}

func (s *sealer) seal(c Config) string {
	raw, _ := json.Marshal(c) // que des textes et des nombres
	return base64.RawURLEncoding.EncodeToString(s.gcm.Seal(nil, nil, raw, sealLabel))
}

func (s *sealer) open(text string) (Config, error) {
	raw, err := base64.RawURLEncoding.DecodeString(text)
	if err == nil {
		raw, err = s.gcm.Open(nil, nil, raw, sealLabel)
	}
	var c Config
	if err == nil {
		err = json.Unmarshal(raw, &c)
	}
	if err != nil || c.ID == "" {
		return Config{}, ErrInvalid
	}
	return c, nil
}

// Sealed est une connexion confiée à un navigateur.
type Sealed struct {
	Public
	Sealed string `json:"sealed"`
}

// Export renvoie les connexions enregistrées sur le Deck, scellées.
func (s *Store) Export() []Sealed {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := []Sealed{}
	for _, c := range s.list {
		out = append(out, Sealed{c.public(), s.sealer.seal(c)})
	}
	return out
}

// Restore rend utilisables les connexions d'un navigateur, en mémoire seulement.
// Un paquet illisible, scellé par un autre Deck par exemple, est ignoré.
func (s *Store) Restore(sealed []string) []Sealed {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := []Sealed{}
	for _, text := range sealed {
		c, err := s.sealer.open(text)
		if err != nil {
			continue
		}
		if old, ok := s.get(c.ID); !ok || old != c {
			s.visitors[c.ID] = c
			if f := s.open[c.ID]; f != nil {
				f.close()
				delete(s.open, c.ID)
			}
		}
		out = append(out, Sealed{c.public(), text})
	}
	return out
}

// SaveVisitor fait comme Save, mais garde la connexion en mémoire : c'est le
// navigateur qui la conserve, scellée.
func (s *Store) SaveVisitor(ctx context.Context, c Config) (Sealed, error) {
	c, err := s.save(ctx, c, true)
	if err != nil {
		return Sealed{}, err
	}
	return Sealed{c.public(), s.sealer.seal(c)}, nil
}

// ForgetVisitors oublie les connexions des navigateurs.
func (s *Store) ForgetVisitors() {
	s.mu.Lock()
	defer s.mu.Unlock()
	for id := range s.visitors {
		if f := s.open[id]; f != nil {
			f.close()
			delete(s.open, id)
		}
	}
	clear(s.visitors)
}
