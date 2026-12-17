package jobs

import (
	"archive/zip"
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"deckdrop/internal/files"
	"deckdrop/internal/vfs"
)

const secretText = "contenu secret de a, répété. répété. répété.\n"

func TestArchivesProtegees(t *testing.T) {
	for _, name := range []string{"classique.zip", "aes.zip", "contenu.7z", "entete.7z"} {
		t.Run(name, func(t *testing.T) {
			w := setup(t)
			raw, err := os.ReadFile(filepath.Join("testdata", name))
			if err != nil {
				t.Fatal(err)
			}
			p := w.write("src/"+name, raw)
			spec := Spec{Kind: "extract", Src: vfs.Deck, Dst: vfs.Deck, Paths: []string{p}, Dir: filepath.Join(w.root, "dst")}
			j, err := w.Start(context.Background(), spec)
			if err != nil {
				t.Fatal(err)
			}
			stem := strings.TrimSuffix(name, filepath.Ext(name))
			got := w.until(j.ID, over)
			if got.State != Failed || !got.Locked || !strings.Contains(got.Errors[0], errEncrypted.Error()) {
				t.Fatalf("sans mot de passe : %+v", got)
			}
			if err := w.Retry(j.ID, "mauvais"); err != nil {
				t.Fatal(err)
			}
			got = w.until(j.ID, over)
			if got.State != Failed || !got.Locked || !strings.Contains(got.Errors[0], errPassword.Error()) {
				t.Fatalf("mauvais mot de passe : %+v", got)
			}
			if _, err := os.Stat(filepath.Join(w.root, "dst", stem)); err == nil {
				t.Fatal("dossier créé pour rien")
			}
			if err := w.Retry(j.ID, "secret"); err != nil {
				t.Fatal(err)
			}
			got = w.until(j.ID, over)
			if got.State != Done || got.Locked || w.content("dst/"+stem+"/a.txt") != secretText || w.content("dst/"+stem+"/sous/b.txt") != "b" {
				t.Fatalf("bon mot de passe : %+v", got)
			}
		})
	}
}

// Un octet changé doit se voir, même quand la somme de contrôle n'est plus enregistrée.
func TestArchiveProtegeeAbimee(t *testing.T) {
	w := setup(t)
	raw, _ := os.ReadFile("testdata/aes.zip")
	p := w.write("src/aes.zip", raw)
	z, err := zip.OpenReader(p)
	if err != nil {
		t.Fatal(err)
	}
	var at int64
	for _, f := range z.File {
		if f.Name == "a.txt" {
			at, _ = f.DataOffset()
		}
	}
	z.Close()
	raw[at+22] ^= 1
	w.write("src/aes.zip", raw)
	j, err := w.Start(context.Background(), Spec{Kind: "extract", Src: vfs.Deck, Dst: vfs.Deck, Paths: []string{p}, Dir: filepath.Join(w.root, "dst"), Password: "secret"})
	if err != nil {
		t.Fatal(err)
	}
	if got := w.until(j.ID, over); got.State == Done || w.content("dst/aes/a.txt") != "absent" {
		t.Fatalf("%+v", got)
	}
}

func TestMotDePasseJamaisEcrit(t *testing.T) {
	w := setup(t)
	raw, _ := os.ReadFile("testdata/contenu.7z")
	p := w.write("src/contenu.7z", raw)
	j, err := w.Start(context.Background(), Spec{Kind: "extract", Src: vfs.Deck, Dst: vfs.Deck, Paths: []string{p}, Dir: filepath.Join(w.root, "dst"), Password: "tres-secret"})
	if err != nil {
		t.Fatal(err)
	}
	got := w.until(j.ID, over)
	answer, _ := json.Marshal(got)
	journal, err := os.ReadFile(filepath.Join(w.opt.Dir, j.ID+".jsonl"))
	if err != nil {
		t.Fatal(err)
	}
	for _, text := range []string{string(answer), string(journal)} {
		if strings.Contains(text, "tres-secret") || strings.Contains(strings.ToLower(text), `"password"`) {
			t.Fatal("mot de passe écrit :", text)
		}
	}
	var s Spec
	if json.Unmarshal([]byte(`{"password":"lu"}`), &s) != nil || s.Password != "lu" {
		t.Fatal("mot de passe ignoré dans la demande")
	}
}

func (w *world) compress(name, conflict string, paths ...string) (Job, error) {
	return w.Start(context.Background(), Spec{Kind: "compress", Src: vfs.Deck, Dst: vfs.Deck, Paths: paths, Dir: filepath.Join(w.root, "dst"), Name: name, Conflict: conflict})
}

func TestCreerUneArchive(t *testing.T) {
	for _, name := range []string{"Jeu complet.zip", "Jeu complet.tar.zst"} {
		t.Run(name, func(t *testing.T) {
			w := setup(t)
			big := random(3 << 20)
			w.write("src/jeu/données.bin", big)
			w.write("src/jeu/sous/é.txt", []byte(strings.Repeat("texte ", 5000)))
			w.write("src/jeu/photo.jpg", []byte("déjà compressé"))
			run := w.write("src/jeu/lancer.sh", []byte("#!/bin/sh\n"))
			_ = os.Chmod(run, 0o755)
			_ = os.Mkdir(filepath.Join(w.root, "src/jeu/vide"), 0o755)
			_ = os.Symlink("lancer.sh", filepath.Join(w.root, "src/jeu/lien"))
			other := w.write("src/autre/jeu", []byte("même nom"))

			j, err := w.compress(name, "", filepath.Join(w.root, "src/jeu"), other)
			if err != nil {
				t.Fatal(err)
			}
			got := w.until(j.ID, over)
			if got.State != Done || got.BytesDone != got.Bytes {
				t.Fatalf("%+v", got)
			}
			// Jamais écrasée sans accord.
			if _, err := w.compress(name, "", other); !errors.As(err, new(*ConflictError)) {
				t.Fatal("conflit attendu", err)
			}
			j, err = w.compress(name, "rename", other)
			if err != nil {
				t.Fatal(err)
			}
			w.until(j.ID, over)
			stem, ext := splitArchive(name)
			if w.content("dst/"+stem+" (1)."+ext) == "absent" {
				t.Fatal("second nom attendu")
			}

			// Relue par DeckDrop, puis par un autre outil.
			x, err := w.Start(context.Background(), Spec{Kind: "extract", Src: vfs.Deck, Dst: vfs.Deck, Paths: []string{filepath.Join(w.root, "dst", name)}, Dir: filepath.Join(w.root, "src")})
			if err != nil {
				t.Fatal(err)
			}
			if got := w.until(x.ID, over); got.State != Done {
				t.Fatalf("%+v", got)
			}
			out := "src/" + stem + "/"
			if w.content(out+"jeu/données.bin") != string(big) || w.content(out+"jeu/photo.jpg") != "déjà compressé" || w.content(out+"jeu (1)") != "même nom" {
				t.Fatal("contenu différent")
			}
			if i, err := os.Stat(filepath.Join(w.root, out, "jeu/lancer.sh")); err != nil || i.Mode()&0o100 == 0 {
				t.Fatal("droit d'exécution perdu")
			}
			if i, err := os.Stat(filepath.Join(w.root, out, "jeu/vide")); err != nil || !i.IsDir() {
				t.Fatal("dossier vide oublié")
			}
			check := exec.Command("unzip", "-tq", filepath.Join(w.root, "dst", name))
			if ext != "zip" {
				check = exec.Command("tar", "--zstd", "-tf", filepath.Join(w.root, "dst", name))
			}
			if _, err := exec.LookPath(check.Args[0]); err == nil {
				if text, err := check.CombinedOutput(); err != nil {
					t.Fatalf("%s : %s", err, text)
				}
			}
			w.clean("dst")
		})
	}
}

func TestArchiveRefusee(t *testing.T) {
	w := setup(t)
	p := w.write("dst/a.txt", []byte("a"))
	for _, name := range []string{"", "sans-format", "x.rar", "../x.zip", ".zip"} {
		if _, err := w.compress(name, "", p); err == nil {
			t.Errorf("nom accepté : %q", name)
		}
	}
	z := w.write("dst/z.zip", []byte("pas un zip"))
	if _, err := w.compress("z.zip", "replace", z); err == nil {
		t.Error("archive qui se contient elle-même")
	}
	if _, err := w.compress("b.zip", "", filepath.Join(w.root, "prive")); err == nil {
		t.Error("réglages compressés")
	}
}

func TestArchiveAnnulee(t *testing.T) {
	w := setup(t)
	p := w.write("src/gros.bin", random(8<<20))
	j, err := w.compress("gros.zip", "", p)
	if err != nil {
		t.Fatal(err)
	}
	w.Cancel(j.ID)
	if got := w.until(j.ID, over); got.State != Cancelled {
		t.Fatalf("%+v", got)
	}
	if w.content("dst/gros.zip") != "absent" {
		t.Fatal("archive incomplète laissée en place")
	}
	w.clean("dst")
}

// tiny est le disque du Deck avec presque plus de place.
type tiny struct {
	*files.Files
	free uint64
}

func (d tiny) Room(string) (uint64, error) { return d.free, nil }

func TestEspaceVerifieAvantDeCopier(t *testing.T) {
	w := setup(t)
	open := w.opt.Open
	disk := tiny{free: 1000}
	w.opt.Open = func(name string) (vfs.FS, int, error) {
		f, n, err := open(name)
		if d, ok := f.(*files.Files); ok && name == vfs.Deck {
			disk.Files = d
			return disk, n, err
		}
		return f, n, err
	}
	w.Manager = New(w.opt)
	small, large := w.write("src/petit.bin", random(600)), w.write("src/gros/b.bin", random(700))
	got := w.until(w.start("copy", "", small, filepath.Dir(large)), over)
	if got.State != Failed || !strings.Contains(got.Errors[0], "il manque 300 octets") {
		t.Fatalf("%+v", got)
	}
	if w.content("dst/petit.bin") != "absent" {
		t.Fatal("copie commencée malgré tout")
	}
	// Ce qui est remplacé ou ignoré ne compte pas.
	w.write("dst/gros/b.bin", random(500))
	if got := w.until(w.start("copy", "replace", small, filepath.Dir(large)), over); got.State != Done {
		t.Fatalf("%+v", got)
	}
	// Changer de dossier sur le même volume ne prend aucune place.
	disk.free = 0
	j, err := w.Start(context.Background(), Spec{Kind: "move", Src: vfs.Deck, Dst: vfs.Deck, Paths: []string{small}, Dir: filepath.Join(w.root, "src/gros")})
	if err != nil {
		t.Fatal(err)
	}
	got = w.until(j.ID, over)
	if got.State != Done || len(got.Renamed) != 1 || got.Renamed[0].To != filepath.Join(w.root, "src/gros/petit.bin") {
		t.Fatalf("%+v", got)
	}
}
