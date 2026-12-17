// Package remote gère les connexions SFTP, FTP, SMB, WebDAV et S3, via rclone.
package remote

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

var (
	ErrUnknown = errors.New("connexion inconnue")
	ErrInvalid = errors.New("réglages de connexion incomplets")
	ErrSecret  = errors.New("ressaisis le mot de passe : le serveur ou l'utilisateur a changé")
)

// Config décrit une connexion. Les secrets ne quittent jamais le Deck.
type Config struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Type     string `json:"type"` // sftp, ftp, smb, webdav, s3
	Host     string `json:"host,omitempty"`
	Port     int    `json:"port,omitempty"`
	User     string `json:"user,omitempty"`
	Start    string `json:"start,omitempty"`    // dossier ouvert par défaut
	TLS      string `json:"tls,omitempty"`      // FTP : "", explicit ou implicit
	Insecure bool   `json:"insecure,omitempty"` // FTP : accepter un certificat non vérifié
	URL      string `json:"url,omitempty"`      // WebDAV, et adresse S3 hors Amazon
	Region   string `json:"region,omitempty"`   // S3
	Domain   string `json:"domain,omitempty"`   // SMB
	HostKey  string `json:"host_key,omitempty"` // SFTP : « algorithme base64 »

	Password   string `json:"password,omitempty"` // mot de passe, ou clé secrète S3
	PrivateKey string `json:"private_key,omitempty"`
}

// Public est la forme envoyée au navigateur.
type Public struct {
	Config
	HasPassword bool `json:"has_password"`
	HasKey      bool `json:"has_key"`
}

func (c Config) public() Public {
	p := Public{Config: c, HasPassword: c.Password != "", HasKey: c.PrivateKey != ""}
	p.Password, p.PrivateKey = "", ""
	return p
}

func (c *Config) normalize() error {
	c.Name, c.Host, c.User, c.URL = strings.TrimSpace(c.Name), strings.TrimSpace(c.Host), strings.TrimSpace(c.User), strings.TrimSpace(c.URL)
	if c.Port < 0 || c.Port > 65535 {
		return ErrInvalid
	}
	if c.Start != "" {
		c.Start = "/" + strings.Trim(c.Start, "/")
	}
	if c.URL != "" {
		u, err := url.Parse(c.URL)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			return ErrInvalid
		}
	}
	switch c.Type {
	case "sftp", "ftp", "smb":
		if c.Host == "" || strings.ContainsAny(c.Host, "/ ") {
			return ErrInvalid
		}
	case "webdav":
		if c.URL == "" {
			return ErrInvalid
		}
	case "s3":
		if c.User == "" {
			return ErrInvalid
		}
	default:
		return ErrInvalid
	}
	if c.Type == "ftp" && !slices.Contains([]string{"", "explicit", "implicit"}, c.TLS) {
		return ErrInvalid
	}
	if c.Name == "" {
		c.Name = c.Host
		if u, err := url.Parse(c.URL); c.Name == "" && err == nil {
			c.Name = u.Host
		}
		if c.Name == "" {
			c.Name = strings.ToUpper(c.Type)
		}
	}
	return nil
}

// target identifie le destinataire des secrets.
func (c Config) target() string {
	return fmt.Sprintf("%s|%s|%d|%s|%s|%s|%s|%t", c.Type, c.Host, c.Port, c.User, c.URL, c.Domain, c.TLS, c.Insecure)
}

type Store struct {
	path string

	sealer *sealer

	mu       sync.Mutex
	list     []Config
	visitors map[string]Config // connexions gardées par les navigateurs
	open     map[string]*FS
}

func Open(dir string) (*Store, error) {
	s := &Store{path: filepath.Join(dir, "connexions.json"), open: map[string]*FS{}, visitors: map[string]Config{}}
	var err error
	if s.sealer, err = openSealer(dir); err != nil {
		return nil, err
	}
	raw, err := os.ReadFile(s.path)
	if errors.Is(err, fs.ErrNotExist) {
		return s, nil
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(raw, &s.list); err != nil {
		return nil, fmt.Errorf("connexions illisibles (%s) : %w", s.path, err)
	}
	return s, nil
}

func (s *Store) List() []Public {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := []Public{}
	for _, c := range s.list {
		out = append(out, c.public())
	}
	return out
}

// Describe donne le type des serveurs, et à part tout ce qui permettrait de les reconnaître.
func (s *Store) Describe() (types, secrets []string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, c := range slices.AppendSeq(slices.Clone(s.list), maps.Values(s.visitors)) {
		types = append(types, c.Type)
		secrets = append(secrets, c.Name, c.Host, c.User, c.URL, c.Domain, c.Start, c.Password)
	}
	return types, secrets
}

func (s *Store) get(id string) (Config, bool) {
	if c, ok := s.visitors[id]; ok {
		return c, true
	}
	i := slices.IndexFunc(s.list, func(c Config) bool { return c.ID == id })
	if i < 0 {
		return Config{}, false
	}
	return s.list[i], true
}

// Save teste la connexion puis l'enregistre. Un secret laissé vide est conservé,
// sauf si le destinataire change : il pourrait sinon partir vers un autre serveur.
func (s *Store) Save(ctx context.Context, c Config) (Public, error) {
	c, err := s.save(ctx, c, false)
	if err != nil {
		return Public{}, err
	}
	return c.public(), nil
}

func (s *Store) save(ctx context.Context, c Config, visitor bool) (Config, error) {
	if err := c.normalize(); err != nil {
		return Config{}, err
	}
	if c.ID != "" {
		s.mu.Lock()
		old, ok := s.get(c.ID)
		s.mu.Unlock()
		if !ok {
			return Config{}, ErrUnknown
		}
		if c.Password == "" && c.PrivateKey == "" && (old.Password != "" || old.PrivateKey != "") {
			if c.target() != old.target() {
				return Config{}, ErrSecret
			}
			c.Password, c.PrivateKey = old.Password, old.PrivateKey
		}
	}
	if c.Type == "sftp" {
		if err := checkHostKey(ctx, c); err != nil {
			return Config{}, err
		}
	}
	f, err := connect(c)
	if err != nil {
		return Config{}, err
	}
	start := c.Start
	if start == "" {
		start = "/"
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	if _, err := f.List(ctx, start); err != nil {
		f.close()
		return Config{}, err
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	next := slices.Clone(s.list)
	created := c.ID == ""
	if created {
		c.ID = strings.ToLower(rand.Text())[:12]
	}
	if visitor {
		s.visitors[c.ID] = c
	} else if created {
		next = append(next, c)
	} else if i := slices.IndexFunc(next, func(x Config) bool { return x.ID == c.ID }); i >= 0 {
		next[i] = c
	} else {
		return Config{}, ErrUnknown
	}
	if !visitor {
		if err := s.write(next); err != nil {
			f.close()
			return Config{}, err
		}
	}
	if old := s.open[c.ID]; old != nil {
		old.close()
	}
	s.open[c.ID] = f
	return c, nil
}

func (s *Store) Delete(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.get(id); !ok {
		return ErrUnknown
	}
	if err := s.write(slices.DeleteFunc(slices.Clone(s.list), func(c Config) bool { return c.ID == id })); err != nil {
		return err
	}
	if f := s.open[id]; f != nil {
		f.close()
		delete(s.open, id)
	}
	return nil
}

func (s *Store) write(list []Config) error {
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

// Get renvoie la connexion ouverte, en l'établissant au besoin.
func (s *Store) Get(id string) (*FS, error) {
	s.mu.Lock()
	c, ok := s.get(id)
	f := s.open[id]
	s.mu.Unlock()
	if !ok {
		return nil, ErrUnknown
	}
	if f != nil {
		return f, nil
	}
	f, err := connect(c) // hors verrou : un serveur absent ne doit pas tout bloquer
	if err != nil {
		return nil, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if other := s.open[id]; other != nil {
		f.close()
		return other, nil
	}
	s.open[id] = f
	return f, nil
}
