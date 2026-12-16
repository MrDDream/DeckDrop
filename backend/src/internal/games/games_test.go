package games

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"deckdrop/internal/files"
)

func TestIcones(t *testing.T) {
	home := t.TempDir()
	root := filepath.Join(home, ".local/share/Steam")
	user := filepath.Join(root, "userdata/77")
	hash := strings.Repeat("0a", 20)
	image := func(path string) string {
		t.Helper()
		if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte("x"), 0o600); err != nil {
			t.Fatal(err)
		}
		return path
	}
	cache := filepath.Join(root, "appcache/librarycache")
	image(filepath.Join(cache, "1/library_600x900.jpg"))
	recent := image(filepath.Join(cache, "2", hash+".jpg"))
	old := image(filepath.Join(cache, "3_icon.jpg"))
	image(filepath.Join(cache, "4", hash+".jpg"))
	chosen := image(filepath.Join(user, "config/grid/4_icon.png"))
	shortcut := image(filepath.Join(home, "Jeux/icone.ico"))
	program := image(filepath.Join(home, "Jeux/jeu.exe"))

	f, err := files.New(home, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	l := New(f)
	for _, c := range []struct{ id, icon, want string }{
		{"1", "", ""},
		{"2", "", recent},
		{"3", "", old},
		{"4", "", chosen},
		{"5", shortcut, shortcut},
		{"5", program, ""},
		{"5", filepath.Dir(shortcut), ""},
		{"5", "icone.ico", ""},
	} {
		g := Game{}
		l.setIcon(&g, root, []string{user}, c.id, c.icon)
		if g.icon != c.want || g.Icon != (c.want != "") {
			t.Errorf("%s %q : %q au lieu de %q", c.id, c.icon, g.icon, c.want)
		}
	}
}
