package auth

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"deckdrop/internal/config"
)

func open(t *testing.T, dir string) (*Auth, *config.Store) {
	t.Helper()
	store, err := config.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	a, err := New(store)
	if err != nil {
		t.Fatal(err)
	}
	return a, store
}

func TestCodeInitialEtPersistance(t *testing.T) {
	dir := t.TempDir()
	a, _ := open(t, dir)
	code := a.Code()
	if !a.Enabled() || len(code) != 8 {
		t.Fatal(a.Enabled(), code)
	}
	session, err := a.LoginPassword(code, "c", "test")
	if err != nil {
		t.Fatal(err)
	}
	b, _ := open(t, dir)
	if !b.Valid(session) || b.Code() != "" {
		t.Fatal("session perdue, ou code conservé en clair")
	}
	if _, err := b.LoginPassword(code, "c", "test"); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "deckdrop.json")
	raw, _ := os.ReadFile(path)
	if strings.Contains(string(raw), code) || strings.Contains(string(raw), session) {
		t.Fatal("secret en clair dans les réglages")
	}
	if info, _ := os.Stat(path); info.Mode().Perm() != 0o600 {
		t.Fatal(info.Mode())
	}
}

func TestChangementDeconnecte(t *testing.T) {
	a, _ := open(t, t.TempDir())
	session, _ := a.LoginPassword(a.Code(), "c", "")
	token := a.NewToken()
	if err := a.SetPassword("court"); !errors.Is(err, ErrShort) {
		t.Fatal(err)
	}
	if err := a.SetPassword("un autre secret"); err != nil {
		t.Fatal(err)
	}
	if a.Valid(session) {
		t.Fatal("session toujours valide")
	}
	if _, err := a.LoginToken(token, ""); !errors.Is(err, ErrToken) {
		t.Fatal("ancien QR code toujours valide")
	}
}

func TestJetonUniqueEtExpire(t *testing.T) {
	a, _ := open(t, t.TempDir())
	token := a.NewToken()
	if s, err := a.LoginToken(token, ""); err != nil || !a.Valid(s) {
		t.Fatal(err)
	}
	if _, err := a.LoginToken(token, ""); !errors.Is(err, ErrToken) {
		t.Fatal("jeton réutilisé")
	}
	token = a.NewToken()
	a.now = func() time.Time { return time.Now().Add(tokenLife + time.Second) }
	if _, err := a.LoginToken(token, ""); !errors.Is(err, ErrToken) {
		t.Fatal("jeton expiré accepté")
	}
}

func TestTentativesLimitees(t *testing.T) {
	a, _ := open(t, t.TempDir())
	now := time.Now()
	a.now = func() time.Time { return now }
	for range freeTries {
		if _, err := a.LoginPassword("faux", "pirate", ""); !errors.Is(err, ErrWrong) {
			t.Fatal(err)
		}
	}
	if _, err := a.LoginPassword(a.Code(), "pirate", ""); !errors.Is(err, ErrTooMany) {
		t.Fatal("blocage absent :", err)
	}
	if _, err := a.LoginPassword(a.Code(), "ami", ""); err != nil {
		t.Fatal("autre appareil bloqué :", err)
	}
	now = now.Add(time.Minute)
	if _, err := a.LoginPassword(a.Code(), "pirate", ""); err != nil {
		t.Fatal(err)
	}
}

func TestDesactivationPuisRedemarrage(t *testing.T) {
	dir := t.TempDir()
	a, _ := open(t, dir)
	if err := a.Disable(); err != nil {
		t.Fatal(err)
	}
	if b, _ := open(t, dir); b.Enabled() || b.Code() != "" {
		t.Fatal("le mot de passe est revenu tout seul")
	}
}

func TestReglagesIllisibles(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "deckdrop.json"), []byte("{abîmé"), 0o600)
	if _, err := config.Open(dir); err == nil {
		t.Fatal("réglages abîmés remplacés en silence")
	}
}
