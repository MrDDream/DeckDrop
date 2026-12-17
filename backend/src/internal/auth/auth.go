// Package auth gère le mot de passe facultatif, les sessions et les jetons de QR code.
package auth

import (
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"math/big"
	"slices"
	"strings"
	"sync"
	"time"

	"deckdrop/internal/config"
)

const (
	iterations  = 310_000
	sessionLife = 90 * 24 * time.Hour
	maxSessions = 50
	tokenLife   = 5 * time.Minute
	freeTries   = 5
	maxDelay    = 5 * time.Minute
	MinPassword = 6
	seenPeriod  = time.Hour
)

var (
	ErrWrong   = errors.New("mot de passe incorrect")
	ErrToken   = errors.New("ce QR code a expiré ou a déjà servi")
	ErrTooMany = errors.New("trop de tentatives, réessaie plus tard")
	ErrShort   = errors.New("le mot de passe doit contenir au moins 6 caractères")
)

type attempts struct {
	failures int
	until    time.Time
}

type Auth struct {
	store *config.Store
	now   func() time.Time

	mu       sync.Mutex
	code     string // code généré, affichable jusqu'au prochain redémarrage
	tokens   map[string]time.Time
	attempts map[string]attempts

	hashing sync.Mutex // un seul calcul coûteux à la fois
}

// New prépare l'authentification et génère un code au tout premier lancement.
func New(store *config.Store) (*Auth, error) {
	a := &Auth{store: store, now: time.Now, tokens: map[string]time.Time{}, attempts: map[string]attempts{}}
	if d := store.Get(); d.AuthEnabled && len(d.PasswordHash) == 0 {
		if _, err := a.Generate(); err != nil {
			return nil, err
		}
	}
	return a, nil
}

func (a *Auth) Enabled() bool { return a.store.Get().AuthEnabled }

// Code renvoie le code généré s'il est encore connu en clair.
func (a *Auth) Code() string {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.code
}

// Generate active l'authentification avec un nouveau code à 8 chiffres.
func (a *Auth) Generate() (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(100_000_000))
	if err != nil {
		return "", err
	}
	digits := n.String()
	code := strings.Repeat("0", 8-len(digits)) + digits
	if err := a.set(code); err != nil {
		return "", err
	}
	a.mu.Lock()
	a.code = code
	a.mu.Unlock()
	return code, nil
}

// SetPassword active l'authentification avec un mot de passe choisi.
func (a *Auth) SetPassword(password string) error {
	if len([]rune(password)) < MinPassword {
		return ErrShort
	}
	if err := a.set(password); err != nil {
		return err
	}
	a.mu.Lock()
	a.code = ""
	a.mu.Unlock()
	return nil
}

func (a *Auth) set(password string) error {
	salt := make([]byte, 16)
	rand.Read(salt)
	hash, err := derive(password, salt)
	if err != nil {
		return err
	}
	a.clearTokens()
	// Changer le mot de passe déconnecte tous les navigateurs.
	return a.store.Update(func(d *config.Data) {
		d.AuthEnabled, d.PasswordSalt, d.PasswordHash, d.Sessions = true, salt, hash, nil
	})
}

// Disable retire l'authentification et oublie le mot de passe.
func (a *Auth) Disable() error {
	a.clearTokens()
	a.mu.Lock()
	a.code = ""
	a.mu.Unlock()
	return a.store.Update(func(d *config.Data) {
		d.AuthEnabled, d.PasswordSalt, d.PasswordHash, d.Sessions = false, nil, nil, nil
	})
}

func (a *Auth) LogoutAll() error {
	a.clearTokens()
	return a.store.Update(func(d *config.Data) { d.Sessions = nil })
}

func (a *Auth) clearTokens() {
	a.mu.Lock()
	clear(a.tokens)
	a.mu.Unlock()
}

// NewToken crée un jeton à usage unique pour le QR code.
func (a *Auth) NewToken() string {
	token := random()
	a.mu.Lock()
	defer a.mu.Unlock()
	now := a.now()
	for k, expiry := range a.tokens {
		if now.After(expiry) {
			delete(a.tokens, k)
		}
	}
	a.tokens[fingerprint(token)] = now.Add(tokenLife)
	return token
}

// LoginToken échange un jeton de QR code contre une session.
func (a *Auth) LoginToken(token, agent string) (string, error) {
	a.mu.Lock()
	key := fingerprint(token)
	expiry, ok := a.tokens[key]
	delete(a.tokens, key)
	a.mu.Unlock()
	if !ok || a.now().After(expiry) {
		return "", ErrToken
	}
	return a.open(agent)
}

// LoginPassword vérifie le mot de passe, avec un délai croissant par adresse.
func (a *Auth) LoginPassword(password, client, agent string) (string, error) {
	a.hashing.Lock()
	defer a.hashing.Unlock()
	if a.blocked(client) {
		return "", ErrTooMany
	}
	d := a.store.Get()
	hash, err := derive(password, d.PasswordSalt)
	if err != nil {
		return "", err
	}
	if len(d.PasswordHash) == 0 || subtle.ConstantTimeCompare(hash, d.PasswordHash) != 1 {
		a.failed(client)
		return "", ErrWrong
	}
	a.mu.Lock()
	delete(a.attempts, client)
	a.mu.Unlock()
	return a.open(agent)
}

func (a *Auth) blocked(client string) bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.now().Before(a.attempts[client].until)
}

func (a *Auth) failed(client string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if len(a.attempts) > 1000 {
		clear(a.attempts)
	}
	t := a.attempts[client]
	t.failures++
	if over := t.failures - freeTries; over >= 0 {
		t.until = a.now().Add(min(maxDelay, 10*time.Second<<min(over, 10)))
	}
	a.attempts[client] = t
}

func (a *Auth) open(agent string) (string, error) {
	token := random()
	now := a.now()
	if len(agent) > 200 {
		agent = agent[:200]
	}
	err := a.store.Update(func(d *config.Data) {
		d.Sessions = slices.DeleteFunc(d.Sessions, func(s config.Session) bool { return now.Sub(s.Seen) > sessionLife })
		if extra := len(d.Sessions) - maxSessions + 1; extra > 0 {
			d.Sessions = d.Sessions[extra:]
		}
		d.Sessions = append(d.Sessions, config.Session{Hash: fingerprint(token), Agent: agent, Seen: now})
	})
	return token, err
}

// Valid indique si le jeton de session est reconnu et prolonge sa durée de vie.
func (a *Auth) Valid(token string) bool {
	if token == "" {
		return false
	}
	key, now := fingerprint(token), a.now()
	same := func(s config.Session) bool { return s.Hash == key }
	sessions := a.store.Get().Sessions
	i := slices.IndexFunc(sessions, same)
	if i < 0 || now.Sub(sessions[i].Seen) > sessionLife {
		return false
	}
	if now.Sub(sessions[i].Seen) > seenPeriod { // évite d'écrire à chaque requête
		_ = a.store.Update(func(d *config.Data) {
			if j := slices.IndexFunc(d.Sessions, same); j >= 0 {
				d.Sessions[j].Seen = now
			}
		})
	}
	return true
}

func (a *Auth) Logout(token string) error {
	return a.forget(func(s config.Session) bool { return s.Hash == fingerprint(token) })
}

func (a *Auth) forget(which func(config.Session) bool) error {
	return a.store.Update(func(d *config.Data) { d.Sessions = slices.DeleteFunc(d.Sessions, which) })
}

// Device est un navigateur connecté. ID ne permet pas de retrouver son jeton.
type Device struct {
	ID      string    `json:"id"`
	Agent   string    `json:"agent"`
	Seen    time.Time `json:"seen"`
	Current bool      `json:"current"` // celui qui demande la liste
}

const idLength = 16

// Devices liste les navigateurs connectés, les plus récents d'abord. token est celui du demandeur.
func (a *Auth) Devices(token string) []Device {
	own, out := fingerprint(token), []Device{}
	for _, s := range a.store.Get().Sessions {
		if a.now().Sub(s.Seen) <= sessionLife {
			out = append(out, Device{s.Hash[:idLength], s.Agent, s.Seen, s.Hash == own})
		}
	}
	slices.SortStableFunc(out, func(a, b Device) int { return b.Seen.Compare(a.Seen) })
	return out
}

// Disconnect déconnecte un seul navigateur.
func (a *Auth) Disconnect(id string) error {
	if len(id) != idLength {
		return nil
	}
	return a.forget(func(s config.Session) bool { return strings.HasPrefix(s.Hash, id) })
}

func derive(password string, salt []byte) ([]byte, error) {
	return pbkdf2.Key(sha256.New, password, salt, iterations, 32)
}

func random() string {
	b := make([]byte, 24)
	rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b)
}

func fingerprint(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}
