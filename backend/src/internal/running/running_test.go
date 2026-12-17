package running

import (
	"os"
	"path/filepath"
	"testing"
)

func TestJeuxEnCours(t *testing.T) {
	root := t.TempDir()
	write := func(pid, line string) {
		if err := os.MkdirAll(filepath.Join(root, pid), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(root, pid, "cmdline"), []byte(line), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("10", "bash\x00-c\x00echo SteamLaunch AppId=5\x00")
	write("self", "reaper\x00SteamLaunch\x00AppId=7\x00")
	if New(root).Any() {
		t.Fatal("aucun jeu ne tourne")
	}
	write("11", "/home/deck/.local/share/Steam/ubuntu12_32/reaper\x00SteamLaunch\x00AppId=3355640321\x00--\x00/jeu\x00")
	g := New(root)
	if !g.Any() || !g.Has(3355640321) || g.Has(620) {
		t.Fatal(g.List())
	}
}
