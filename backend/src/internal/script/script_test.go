package script

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type bench struct {
	*Runner
	t   *testing.T
	dir string
}

func setup(t *testing.T) *bench {
	dir := t.TempDir()
	b := &bench{New(dir, func() func() { return func() {} }), t, dir}
	t.Cleanup(b.StopAll)
	return b
}

func (b *bench) start(name, text string) string {
	b.t.Helper()
	path := filepath.Join(b.dir, name)
	if err := os.WriteFile(path, []byte(text), 0o644); err != nil {
		b.t.Fatal(err)
	}
	id, err := b.Start(path)
	if err != nil {
		b.t.Fatal(err)
	}
	return id
}

// until lit la sortie jusqu'à ce que done soit vrai.
func (b *bench) until(id string, done func(State, string) bool) (State, string) {
	b.t.Helper()
	var all string
	var s State
	var at int64
	for deadline := time.Now().Add(15 * time.Second); time.Now().Before(deadline); {
		var err error
		if s, err = b.Wait(context.Background(), id, at, s.Secret, time.Second); err != nil {
			b.t.Fatal(err)
		}
		all, at = all+s.Text, s.Next
		if done(s, all) {
			return s, all
		}
	}
	b.t.Fatalf("trop long : %+v %q", s, all)
	return s, all
}

func over(s State, _ string) bool { return !s.Alive }

func TestSortieEtCode(t *testing.T) {
	b := setup(t)
	s, text := b.until(b.start("a.sh", "#!/bin/bash\npwd\necho erreur >&2\necho $HOME $LD_LIBRARY_PATH\nexit 3\n"), over)
	if s.Code != 3 || s.Stopped || !strings.Contains(text, b.dir+"\r\nerreur\r\n"+b.dir+"\r\n") {
		t.Fatalf("%+v %q", s, text)
	}
	if _, text := b.until(b.start("b.py", "import sys\nprint(sys.stdout.isatty())\n"), over); !strings.Contains(text, "True") {
		t.Fatalf("%q", text)
	}
	path := filepath.Join(b.dir, "notes.txt")
	_ = os.WriteFile(path, []byte("bonjour"), 0o755)
	if _, err := b.Start(path); !errors.Is(err, ErrKind) {
		t.Fatal(err)
	}
}

func TestQuestionPuisMotDePasse(t *testing.T) {
	b := setup(t)
	id := b.start("a.sh", "read -p 'Nom : ' nom\nread -s -p 'Password: ' secret\necho\nsleep 0.6\necho \"$nom $secret\" | rev\n")
	b.until(id, func(_ State, text string) bool { return strings.Contains(text, "Nom : ") })
	if err := b.Input(id, "tres-secret", true); !errors.Is(err, ErrVisible) {
		t.Fatal("un mot de passe ne doit partir que si la saisie est masquée", err)
	}
	if err := b.Input(id, "marin\rautre", false); err != nil {
		t.Fatal(err)
	}
	b.until(id, func(s State, _ string) bool { return s.Secret })
	if err := b.Input(id, "tres-secret", true); err != nil {
		t.Fatal(err)
	}
	s, _ := b.until(id, over)
	_, text := b.until(id, over)
	if s.Code != 0 || strings.Contains(text, "tres-secret") || !strings.Contains(text, "terces-sert ertuaniram") {
		t.Fatalf("%+v %q", s, text)
	}
	if err := b.Input(id, "x", false); !errors.Is(err, ErrEnded) {
		t.Fatal(err)
	}
}

func TestArret(t *testing.T) {
	b := setup(t)
	id := b.start("a.sh", "trap '' TERM INT\necho prêt\nwhile true; do sleep 1; done\n")
	b.until(id, func(_ State, text string) bool { return strings.Contains(text, "prêt") })
	if again, err := b.Start(filepath.Join(b.dir, "a.sh")); err != nil || again != id || len(b.List()) != 1 {
		t.Fatal("le même script ne se lance pas deux fois à la fois", err)
	}
	if err := b.Stop(id); err != nil {
		t.Fatal(err)
	}
	if s, _ := b.until(id, over); !s.Stopped || len(b.List()) != 0 {
		t.Fatalf("%+v", s)
	}
}

func TestProgrammeLaisseEnArrierePlan(t *testing.T) {
	b := setup(t)
	started := time.Now()
	id := b.start("a.sh", "(trap '' HUP; sleep 20) &\necho fini\n")
	if _, text := b.until(id, over); !strings.Contains(text, "fini") || time.Since(started) > 5*time.Second {
		t.Fatalf("%q", text)
	}
}

func TestLongueSortie(t *testing.T) {
	b := setup(t)
	id := b.start("a.sh", "yes 'é€' | head -n 400000\necho FIN\n")
	b.until(id, over)
	s, err := b.Wait(context.Background(), id, 0, false, time.Second)
	if err != nil || !s.Lost || len(s.Text) > kept || !strings.HasSuffix(s.Text, "FIN\r\n") {
		t.Fatal(err, s.Lost, len(s.Text))
	}
}

func TestCaractereCoupe(t *testing.T) {
	x := &run{output: []byte("a€")[:3], alive: true}
	if s := x.state(0); s.Text != "a" || s.Next != 1 {
		t.Fatalf("%+v", s)
	}
	x.output = []byte("a€")
	if s := x.state(1); s.Text != "€" || s.Next != 4 {
		t.Fatalf("%+v", s)
	}
}

// Avec le vrai sudo, dans un conteneur : voir « make test-sudo ».
func TestSudo(t *testing.T) {
	password := os.Getenv("DECKDROP_SUDO")
	if password == "" {
		t.Skip("conteneur de test non lancé")
	}
	b := setup(t)
	id := b.start("a.sh", "sudo -k\nsudo id -un\nsudo sleep 300\n")
	asks := func(s State, _ string) bool { return s.Secret }
	b.until(id, asks)
	if err := b.Input(id, "mauvais", true); err != nil {
		t.Fatal(err)
	}
	b.until(id, func(_ State, text string) bool { return strings.Count(text, "assword") >= 2 })
	b.until(id, asks)
	if err := b.Input(id, password, true); err != nil {
		t.Fatal(err)
	}
	b.until(id, func(_ State, text string) bool { return strings.Contains(text, "root") })
	time.Sleep(500 * time.Millisecond)
	started := time.Now()
	if err := b.Stop(id); err != nil {
		t.Fatal(err)
	}
	s, text := b.until(id, over)
	if !s.Stopped || strings.Contains(text, password) || strings.Contains(text, "mauvais") {
		t.Fatalf("%+v %q", s, text)
	}
	time.Sleep(graceTime)
	left, _ := filepath.Glob("/proc/[0-9]*/cmdline")
	for _, p := range left {
		if raw, _ := os.ReadFile(p); strings.Contains(string(raw), "sleep\x00300") {
			t.Fatal("programme root encore vivant après", time.Since(started))
		}
	}
}
