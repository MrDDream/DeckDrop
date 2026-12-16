package upload

import (
	"bytes"
	"errors"
	"fmt"
	"hash/crc32"
	"math/rand"
	"os"
	"path/filepath"
	"testing"
	"time"

	"deckdrop/internal/files"
	"deckdrop/internal/vfs"
)

func setup(t *testing.T) (*Manager, string, func() *Manager) {
	t.Helper()
	home, private := t.TempDir(), t.TempDir()
	f, err := files.New(home, private)
	if err != nil {
		t.Fatal(err)
	}
	return New(f), f.Home, func() *Manager { return New(f) }
}

func write(t *testing.T, m *Manager, id string, offset int64, data []byte) int64 {
	t.Helper()
	next, err := m.Write(id, offset, crc32.ChecksumIEEE(data), data)
	if err != nil {
		t.Fatal(err)
	}
	return next
}

func leftovers(t *testing.T, dir string) int {
	t.Helper()
	found, _ := filepath.Glob(filepath.Join(dir, vfs.PartialPrefix+"*"))
	return len(found)
}

func TestRepriseApresRedemarrage(t *testing.T) {
	m, dir, restart := setup(t)
	data := make([]byte, 100_000)
	rand.New(rand.NewSource(1)).Read(data)
	modified := time.Date(2024, 5, 6, 7, 8, 9, 0, time.UTC)
	req := Request{Dir: dir, Name: "jeu.bin", Size: int64(len(data)), Modified: modified.UnixMilli()}

	s, err := m.Begin(req)
	if err != nil {
		t.Fatal(err)
	}
	write(t, m, s.ID, 0, data[:40_000])

	m = restart()
	s, err = m.Begin(req)
	if err != nil {
		t.Fatal(err)
	}
	if s.Offset != 40_000 {
		t.Fatalf("reprise à %d, attendu 40000", s.Offset)
	}
	write(t, m, s.ID, s.Offset, data[40_000:])
	path, size, err := m.Finish(s.ID)
	if err != nil || size != int64(len(data)) {
		t.Fatal(size, err)
	}
	got, _ := os.ReadFile(path)
	if !bytes.Equal(got, data) {
		t.Fatal("contenu différent")
	}
	info, _ := os.Stat(path)
	if !info.ModTime().Equal(modified) || info.Mode().Perm() != 0o644 {
		t.Fatal(info.ModTime(), info.Mode())
	}
	if leftovers(t, dir) != 0 {
		t.Fatal("fichier partiel oublié")
	}
}

func TestMorceauRefuse(t *testing.T) {
	m, dir, _ := setup(t)
	s, err := m.Begin(Request{Dir: dir, Name: "a", Size: 4})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := m.Write(s.ID, 0, 123, []byte("abcd")); !errors.Is(err, ErrChecksum) {
		t.Fatal(err)
	}
	if at, err := m.Write(s.ID, 2, 0, []byte("ab")); !errors.Is(err, ErrOffset) || at != 0 {
		t.Fatal(at, err)
	}
	if _, err := m.Write(s.ID, 0, 0, []byte("abcde")); !errors.Is(err, ErrSize) {
		t.Fatal(err)
	}
	if _, _, err := m.Finish(s.ID); !errors.Is(err, ErrSize) {
		t.Fatal("fichier incomplet accepté :", err)
	}
	if err := m.Cancel(s.ID); err != nil || leftovers(t, dir) != 0 {
		t.Fatal(err)
	}
}

func TestConflits(t *testing.T) {
	m, dir, _ := setup(t)
	target := filepath.Join(dir, "photo.png")
	os.WriteFile(target, []byte("ancien"), 0o600)
	send := func(c Conflict) (string, error) {
		s, err := m.Begin(Request{Dir: dir, Name: "photo.png", Size: 4, Conflict: c})
		if err != nil {
			return "", err
		}
		write(t, m, s.ID, 0, []byte("neuf"))
		path, _, err := m.Finish(s.ID)
		return path, err
	}
	if _, err := send(Fail); !errors.Is(err, ErrExists) {
		t.Fatal(err)
	}
	if p, err := send(Rename); err != nil || filepath.Base(p) != "photo (1).png" {
		t.Fatal(p, err)
	}
	if p, err := send(Rename); err != nil || filepath.Base(p) != "photo (2).png" {
		t.Fatal(p, err)
	}
	if got, _ := os.ReadFile(target); string(got) != "ancien" {
		t.Fatal("fichier écrasé sans accord")
	}
	if _, err := send(Replace); err != nil {
		t.Fatal(err)
	}
	info, _ := os.Stat(target)
	if got, _ := os.ReadFile(target); string(got) != "neuf" || info.Mode().Perm() != 0o600 {
		t.Fatal(string(got), info.Mode())
	}
}

func TestFichierApparuPendantEnvoi(t *testing.T) {
	m, dir, _ := setup(t)
	s, err := m.Begin(Request{Dir: dir, Name: "a", Size: 1})
	if err != nil {
		t.Fatal(err)
	}
	write(t, m, s.ID, 0, []byte("x"))
	os.WriteFile(filepath.Join(dir, "a"), []byte("autre"), 0o600)
	if _, _, err := m.Finish(s.ID); !errors.Is(err, ErrExists) {
		t.Fatal(err)
	}
	if got, _ := os.ReadFile(filepath.Join(dir, "a")); string(got) != "autre" {
		t.Fatal("fichier écrasé")
	}
}

func TestLienSymboliqueNonRemplace(t *testing.T) {
	m, dir, _ := setup(t)
	secret := filepath.Join(t.TempDir(), "secret")
	os.WriteFile(secret, []byte("intact"), 0o600)
	os.Symlink(secret, filepath.Join(dir, "lien"))
	if _, err := m.Begin(Request{Dir: dir, Name: "lien", Size: 1, Conflict: Replace}); !errors.Is(err, ErrTarget) {
		t.Fatal(err)
	}
}

func TestNomsEtEspace(t *testing.T) {
	m, dir, _ := setup(t)
	for _, name := range []string{"", ".", "..", "../x", "a/b", "a\x00", vfs.PartialPrefix + "x"} {
		if _, err := m.Begin(Request{Dir: dir, Name: name}); !errors.Is(err, vfs.ErrName) {
			t.Errorf("%q accepté : %v", name, err)
		}
	}
	if _, err := m.Begin(Request{Dir: dir, Name: "enorme", Size: 1 << 60}); !errors.Is(err, ErrSpace) {
		t.Fatal(err)
	}
	if leftovers(t, dir) != 0 {
		t.Fatal("fichier partiel oublié")
	}
	if _, err := m.Begin(Request{Dir: dir, Name: "negatif", Size: -1}); !errors.Is(err, ErrRequest) {
		t.Fatal(err)
	}
}

func TestFichierVide(t *testing.T) {
	m, dir, _ := setup(t)
	s, err := m.Begin(Request{Dir: dir, Name: "vide"})
	if err != nil {
		t.Fatal(err)
	}
	if p, _, err := m.Finish(s.ID); err != nil || filepath.Base(p) != "vide" {
		t.Fatal(p, err)
	}
}

func TestNettoyageAnciensPartiels(t *testing.T) {
	m, dir, _ := setup(t)
	old, recent := filepath.Join(dir, vfs.PartialPrefix+"vieux"), filepath.Join(dir, vfs.PartialPrefix+"recent")
	os.WriteFile(old, nil, 0o600)
	os.WriteFile(recent, nil, 0o600)
	past := time.Now().Add(-2 * staleAge)
	os.Chtimes(old, past, past)
	s, err := m.Begin(Request{Dir: dir, Name: "a", Size: 1})
	if err != nil {
		t.Fatal(err)
	}
	m.Cancel(s.ID)
	if _, err := os.Stat(old); err == nil {
		t.Fatal("ancien partiel conservé")
	}
	if _, err := os.Stat(recent); err != nil {
		t.Fatal("partiel récent supprimé")
	}
}

func TestSousDossiers(t *testing.T) {
	m, dir, _ := setup(t)
	s, err := m.Begin(Request{Dir: dir, Sub: "a/b", Name: "c"})
	if err != nil {
		t.Fatal(err)
	}
	if p, _, err := m.Finish(s.ID); err != nil || p != filepath.Join(dir, "a/b/c") {
		t.Fatal(p, err)
	}
	for _, sub := range []string{"..", "a/../..", "/etc", "a//b"} {
		if _, err := m.Begin(Request{Dir: dir, Sub: sub, Name: "c"}); !errors.Is(err, vfs.ErrName) {
			t.Errorf("%q accepté : %v", sub, err)
		}
	}
}

func TestLotDePetitsFichiers(t *testing.T) {
	m, dir, _ := setup(t)
	if err := os.WriteFile(filepath.Join(dir, "pris.txt"), []byte("ancien"), 0o644); err != nil {
		t.Fatal(err)
	}
	small := func(sub, name, text string, c Conflict) Small {
		return Small{Request{Dir: dir, Sub: sub, Name: name, Size: int64(len(text)), Modified: 1_700_000_000_000, Conflict: c}, fmt.Sprintf("%08x", crc32.ChecksumIEEE([]byte(text)))}
	}
	list := []Small{small("", "a.txt", "aaa", ""), small("x/y", "b.txt", "bb", ""), small("", "pris.txt", "nouveau", ""), small("", "pris.txt", "double", Rename), small("", "../pirate", "p", ""), small("", "vide", "", ""), small("../..", "c", "c", "")}
	data := []byte("aaabbnouveaudoublepc")
	out, err := m.Batch(list, data)
	if err != nil {
		t.Fatal(err)
	}
	for i, want := range []error{nil, nil, ErrExists, nil, vfs.ErrName, nil, vfs.ErrName} {
		if !errors.Is(out[i].Err, want) {
			t.Errorf("%d : %v", i, out[i].Err)
		}
	}
	for name, want := range map[string]string{"a.txt": "aaa", "x/y/b.txt": "bb", "pris.txt": "ancien", "pris (1).txt": "double", "vide": ""} {
		if raw, err := os.ReadFile(filepath.Join(dir, name)); err != nil || string(raw) != want {
			t.Errorf("%s : %q %v", name, raw, err)
		}
	}
	if info, _ := os.Stat(filepath.Join(dir, "a.txt")); info.ModTime().UnixMilli() != 1_700_000_000_000 || info.Mode().Perm() != 0o644 {
		t.Error(info.ModTime(), info.Mode())
	}
	// Une seule somme fausse : rien n'est écrit.
	list = []Small{small("", "d.txt", "dd", ""), small("", "e.txt", "ee", "")}
	if _, err := m.Batch(list, []byte("ddeX")); !errors.Is(err, ErrChecksum) {
		t.Fatal(err)
	}
	if _, err := m.Batch(list, []byte("dde")); !errors.Is(err, ErrSize) {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "d.txt")); err == nil || leftovers(t, dir) != 0 {
		t.Fatal("restes d'un lot refusé")
	}
}
