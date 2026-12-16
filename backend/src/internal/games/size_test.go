package games

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
	"time"

	"deckdrop/internal/files"
)

func TestTailleNonSteam(t *testing.T) {
	root := t.TempDir()
	home := filepath.Join(root, "home")
	write := func(path string, size int) {
		t.Helper()
		path = filepath.Join(home, path)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, bytes.Repeat([]byte("x"), size), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	write("Games/Simple/jeu.exe", 100)
	write("Games/Simple/data/niveau.pak", 900)
	write("Games/Unreal/Projet/Binaries/Win64/jeu.exe", 10)
	write("Games/Unreal/Projet/Content/tout.pak", 500)
	write("Games/Unreal/Engine/lib.dll", 40)
	write("Applications/Outil.AppImage", 77)
	write("Applications/autre.AppImage", 5000)
	write("Downloads/seul.exe", 33)
	write("Downloads/film.mkv", 9000)
	write("Emulation/tools/launchers/emu.sh", 5)
	write("Emulation/roms/snes/mon jeu.sfc", 222)
	write("Emulation/roms/psx/disque.cue", 3)

	var raw bytes.Buffer
	raw.WriteString("\x00shortcuts\x00")
	add := func(i byte, name, exe, options string) {
		raw.WriteString("\x00" + string('a'+i) + "\x00\x02appid\x00")
		raw.Write([]byte{i + 1, 0, 0, 200})
		raw.WriteString("\x01AppName\x00" + name + "\x00\x01Exe\x00" + exe + "\x00\x01LaunchOptions\x00" + options + "\x00\x08")
	}
	q := func(p string) string { return `"` + filepath.Join(home, p) + `"` }
	add(0, "simple", q("Games/Simple/jeu.exe"), "")
	add(1, "unreal", q("Games/Unreal/Projet/Binaries/Win64/jeu.exe"), "")
	add(2, "appimage", q("Applications/Outil.AppImage"), "--plein-ecran")
	add(3, "seul", q("Downloads/seul.exe"), "")
	add(4, "rom", q("Emulation/tools/launchers/emu.sh"), "-L /coeur.so "+q("Emulation/roms/snes/mon jeu.sfc"))
	add(5, "cue", q("Emulation/tools/launchers/emu.sh"), q("Emulation/roms/psx/disque.cue"))
	add(6, "flatpak", `"/usr/bin/flatpak"`, "run org.exemple.Jeu")
	raw.WriteString("\x08\x08")
	write(".local/share/Steam/userdata/7/config/shortcuts.vdf", 0)
	if err := os.WriteFile(filepath.Join(home, ".local/share/Steam/userdata/7/config/shortcuts.vdf"), raw.Bytes(), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(root, "reglages"), 0o755); err != nil {
		t.Fatal(err)
	}
	f, err := files.New(home, filepath.Join(root, "reglages"))
	if err != nil {
		t.Fatal(err)
	}
	l := New(f)
	read := func() map[string]Game {
		t.Helper()
		for end := time.Now().Add(5 * time.Second); ; time.Sleep(5 * time.Millisecond) {
			out, busy := map[string]Game{}, false
			for _, g := range l.List() {
				out[g.Name], busy = g, busy || g.Measuring
			}
			if !busy {
				return out
			}
			if time.Now().After(end) {
				t.Fatal("mesure sans fin")
			}
		}
	}
	got := read()
	for name, want := range map[string]int64{"simple": 1000, "unreal": 550, "appimage": 77, "seul": 33, "rom": 222, "cue": 0, "flatpak": 0} {
		if got[name].Size != want {
			t.Errorf("%s : %d au lieu de %d", name, got[name].Size, want)
		}
	}
	if dir := got["unreal"].Folders[0].Path; filepath.Base(dir) != "Unreal" {
		t.Error("dossier du jeu :", dir)
	}

	// Après un transfert, la taille suit sans disparaître pendant le calcul.
	write("Games/Simple/data/ajout.pak", 1000)
	l.Invalidate()
	for end := time.Now().Add(5 * time.Second); ; time.Sleep(5 * time.Millisecond) {
		size := read()["simple"].Size
		if size == 2000 {
			break
		}
		if size != 1000 || time.Now().After(end) {
			t.Fatal(size)
		}
	}
}
