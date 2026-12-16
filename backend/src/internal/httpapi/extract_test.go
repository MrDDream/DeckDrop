package httpapi

import (
	"archive/zip"
	"bytes"
	"encoding/binary"
	"hash/crc32"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"deckdrop/internal/jobs"
)

type item struct {
	name, text string
	flags      uint16
	mode       os.FileMode
}

func zipOf(t *testing.T, items ...item) string {
	t.Helper()
	var b bytes.Buffer
	z := zip.NewWriter(&b)
	for _, i := range items {
		h := &zip.FileHeader{Name: i.name, Method: zip.Deflate, Flags: i.flags, NonUTF8: true}
		if i.mode != 0 {
			h.SetMode(i.mode)
		}
		w, err := z.CreateHeader(h)
		if err != nil {
			t.Fatal(err)
		}
		w.Write([]byte(i.text))
	}
	z.Close()
	return b.String()
}

// rarOf écrit un RAR 5 sans compression : aucun outil libre ne sait en créer.
func rarOf(items ...item) string {
	block := func(parts ...any) []byte {
		var b []byte
		for _, p := range parts {
			switch v := p.(type) {
			case int:
				b = binary.AppendUvarint(b, uint64(v))
			case uint32:
				b = binary.LittleEndian.AppendUint32(b, v)
			case string:
				b = append(binary.AppendUvarint(b, uint64(len(v))), v...)
			}
		}
		b = append(binary.AppendUvarint(nil, uint64(len(b))), b...)
		return append(binary.LittleEndian.AppendUint32(nil, crc32.ChecksumIEEE(b)), b...)
	}
	out := append([]byte("Rar!\x1a\x07\x01\x00"), block(1, 0, 0)...)
	for _, i := range items {
		out = append(out, block(2, 2, len(i.text), 4, len(i.text), 0o100644, crc32.ChecksumIEEE([]byte(i.text)), 0, 1, i.name)...)
		out = append(out, i.text...)
	}
	return string(append(out, block(5, 0, 0)...))
}

func (e *env) extract(paths ...string) jobs.Job {
	return e.job(jobs.Spec{Kind: "extract", Src: "deck", Paths: paths, Dst: "deck", Dir: filepath.Join(e.home, "sortie")})
}

func TestExtraire(t *testing.T) {
	e := setup(t)
	e.login()
	os.Mkdir(filepath.Join(e.home, "sortie"), 0o755)
	out := func(p string) string { return content(filepath.Join(e.home, "sortie", p)) }

	mods := e.write("Mods.zip", zipOf(t,
		item{name: "lisez-moi.txt", text: "bonjour"}, item{name: "vide/"}, item{name: "sous/dossier/a.txt", text: "a"},
		item{name: `windows\b.txt`, text: "b"}, item{name: "\x82t\x82.txt", text: "été"}, item{name: "lancer.sh", text: "#!", mode: 0o755},
		item{name: "lien", text: "/etc/passwd", mode: os.ModeSymlink | 0o777}, item{name: "../dehors.txt", text: "x"}, item{name: "/etc/absolu", text: "y"}))
	j := e.extract(mods)
	if j.State != jobs.Partial || len(j.Errors) != 1 || !strings.Contains(j.Errors[0], "dehors") || j.Skipped != 1 || j.FilesDone != 6 {
		t.Fatalf("%+v", j)
	}
	for p, want := range map[string]string{"Mods/lisez-moi.txt": "bonjour", "Mods/sous/dossier/a.txt": "a", "Mods/windows/b.txt": "b", "Mods/été.txt": "été", "Mods/etc/absolu": "y", "Mods/lien": "absent", "dehors.txt": "absent"} {
		if got := out(p); got != want {
			t.Errorf("%s : %q", p, got)
		}
	}
	if i, err := os.Stat(filepath.Join(e.home, "sortie/Mods/lancer.sh")); err != nil || i.Mode()&0o100 == 0 {
		t.Error("droit d'exécution perdu")
	}
	if i, err := os.Stat(filepath.Join(e.home, "sortie/Mods/vide")); err != nil || !i.IsDir() {
		t.Error("dossier vide oublié")
	}

	// Une seconde extraction ne touche pas à la première.
	os.WriteFile(filepath.Join(e.home, "sortie/Mods/lisez-moi.txt"), []byte("modifié"), 0o644)
	e.extract(mods)
	if out("Mods/lisez-moi.txt") != "modifié" || out("Mods (1)/lisez-moi.txt") != "bonjour" {
		t.Error("extraction précédente modifiée")
	}

	rar := e.write("Jeu.rar", rarOf(item{name: "Jeu/data/niveau.bin", text: strings.Repeat("n", 5000)}, item{name: "Jeu/info.txt", text: "ok"}, item{name: "Jeu/../../dehors.txt", text: "x"}))
	if j := e.extract(rar); j.FilesDone != 2 || len(j.Errors) != 1 || out("Jeu/info.txt") != "ok" || len(out("Jeu/data/niveau.bin")) != 5000 || out("dehors.txt") != "absent" {
		t.Fatalf("%+v", j)
	}

	for name, text := range map[string]string{
		"secret.zip": zipOf(t, item{name: "a.txt", text: "a", flags: 1}), "faux.zip": "pas un zip", "faux.rar": "pas un rar", "vide.zip": zipOf(t),
	} {
		j := e.extract(e.write(name, text))
		if j.State != jobs.Failed || len(j.Errors) != 1 {
			t.Errorf("%s : %+v", name, j)
		}
		if _, err := os.Stat(filepath.Join(e.home, "sortie", strings.TrimSuffix(name, filepath.Ext(name)))); err == nil {
			t.Errorf("%s : dossier créé pour rien", name)
		}
	}

	// Contenu abîmé : le fichier n'apparaît pas, au lieu d'être tronqué.
	bad := []byte(rarOf(item{name: "a.txt", text: "contenu"}))
	copy(bad[bytes.Index(bad, []byte("contenu")):], "CASSE")
	if j := e.extract(e.write("abime.rar", string(bad))); j.State != jobs.Failed || out("abime/a.txt") != "absent" {
		t.Errorf("%+v %q", j, out("abime/a.txt"))
	}
	if code, _ := e.json("POST", "/api/jobs", jobs.Spec{Kind: "extract", Src: "deck", Paths: []string{e.write("notes.txt", "x")}, Dst: "deck", Dir: e.home}); code != 400 {
		t.Error("type refusé attendu", code)
	}
	if code, _ := e.json("POST", "/api/jobs", jobs.Spec{Kind: "extract", Src: "deck", Paths: []string{rar}, Dst: "deck", Dir: e.settings}); code == 200 {
		t.Error("extraction dans les réglages")
	}
}
