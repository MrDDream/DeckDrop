package jobs

import (
	"bytes"
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"deckdrop/internal/files"
	"deckdrop/internal/vfs"
)

// server est un dossier local présenté comme un serveur capricieux.
type server struct {
	*files.Files
	mu    sync.Mutex
	read  map[string]int64 // octets lus par fichier
	trick func(name string, at int64) error
}

func (s *server) Open(ctx context.Context, p string, offset int64) (io.ReadCloser, error) {
	if err := s.try(filepath.Base(p), offset); err != nil {
		return nil, err
	}
	r, err := s.Files.Open(ctx, p, offset)
	return &body{r, s, filepath.Base(p), offset}, err
}

func (s *server) try(name string, at int64) error {
	s.mu.Lock()
	trick := s.trick
	s.mu.Unlock()
	if trick == nil {
		return nil
	}
	return trick(name, at)
}

func (s *server) set(trick func(string, int64) error) {
	s.mu.Lock()
	s.trick = trick
	s.mu.Unlock()
}

func (s *server) total(name string) int64 {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.read[name]
}

type body struct {
	io.ReadCloser
	s    *server
	name string
	at   int64
}

func (b *body) Read(p []byte) (int, error) {
	if err := b.s.try(b.name, b.at); err != nil {
		return 0, err
	}
	n, err := b.ReadCloser.Read(p[:min(len(p), 64<<10)])
	b.at += int64(n)
	b.s.mu.Lock()
	b.s.read[b.name] += int64(n)
	b.s.mu.Unlock()
	return n, err
}

type world struct {
	t    *testing.T
	root string
	srv  *server
	opt  Options
	*Manager
}

func setup(t *testing.T) *world {
	root, _ := filepath.EvalSymlinks(t.TempDir())
	for _, d := range []string{"prive", "src", "dst", "journal"} {
		if err := os.Mkdir(filepath.Join(root, d), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	f, err := files.New(root, filepath.Join(root, "prive"))
	if err != nil {
		t.Fatal(err)
	}
	w := &world{t: t, root: root, srv: &server{Files: f, read: map[string]int64{}}}
	w.opt = Options{Dir: filepath.Join(root, "journal"), Awake: func() func() { return func() {} }, Trash: os.Remove, Open: func(name string) (vfs.FS, int, error) {
		if name == "srv" {
			return w.srv, 2, nil
		}
		return f, 1, nil
	}}
	w.Manager = New(w.opt)
	return w
}

func (w *world) write(name string, data []byte) string {
	w.t.Helper()
	p := filepath.Join(w.root, name)
	_ = os.MkdirAll(filepath.Dir(p), 0o755)
	if err := os.WriteFile(p, data, 0o644); err != nil {
		w.t.Fatal(err)
	}
	old := time.Now().Add(-time.Hour).Truncate(time.Second)
	_ = os.Chtimes(p, old, old)
	return p
}

func (w *world) content(name string) string {
	raw, err := os.ReadFile(filepath.Join(w.root, name))
	if err != nil {
		return "absent"
	}
	return string(raw)
}

func (w *world) start(kind string, conflict string, paths ...string) string {
	w.t.Helper()
	j, err := w.Start(context.Background(), Spec{Kind: kind, Src: "srv", Dst: vfs.Deck, Paths: paths, Dir: filepath.Join(w.root, "dst"), Conflict: conflict})
	if err != nil {
		w.t.Fatal(err)
	}
	return j.ID
}

func (w *world) until(id string, ok func(Job) bool) Job {
	w.t.Helper()
	var last Job
	for range 1500 {
		for _, j := range w.List() {
			if j.ID == id {
				if last = j; ok(j) {
					return j
				}
			}
		}
		time.Sleep(10 * time.Millisecond)
	}
	w.t.Fatalf("attente trop longue : %+v", last)
	return Job{}
}

func over(j Job) bool { return j.State.over() }

// crash fait comme si DeckDrop s'arrêtait net : l'ancien travail reste bloqué, un
// nouveau gestionnaire relit le journal.
func (w *world) crash() {
	w.Manager = New(w.opt)
	w.Restore(Load(w.opt.Dir))
}

func (w *world) clean(where string) {
	w.t.Helper()
	time.Sleep(50 * time.Millisecond)
	left, _ := filepath.Glob(filepath.Join(w.root, where, vfs.PartialPrefix+"*"))
	journals, _ := filepath.Glob(filepath.Join(w.opt.Dir, "*"))
	if len(left)+len(journals) > 0 {
		w.t.Fatal("restes :", left, journals)
	}
}

func random(n int) []byte {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return b
}

var stuck = make(chan struct{})

func TestCoupureReprendAuMemeEndroit(t *testing.T) {
	w := setup(t)
	data := random(6 << 20)
	p := w.write("src/film.mkv", data)
	cuts := 0
	w.srv.set(func(_ string, at int64) error {
		if at >= int64(2+2*cuts)<<20 && cuts < 2 {
			cuts++
			return fmt.Errorf("%w : câble débranché", vfs.ErrLost)
		}
		return nil
	})
	j := w.until(w.start("copy", "", p), over)
	if j.State != Done || cuts != 2 || w.content("dst/film.mkv") != string(data) {
		t.Fatal(j, cuts)
	}
	if n := w.srv.total("film.mkv"); n != int64(len(data)) || j.BytesDone != n {
		t.Fatalf("%d octets lus pour un fichier de %d", n, len(data))
	}
	w.clean("dst")
}

func TestSourceModifieePendantUneCoupure(t *testing.T) {
	w := setup(t)
	p := w.write("src/film.mkv", random(6<<20))
	cut := false
	w.srv.set(func(_ string, at int64) error {
		if at >= 1<<20 && !cut {
			cut = true
			_ = os.WriteFile(p, random(6<<20), 0o644)
			return vfs.ErrLost
		}
		return nil
	})
	j := w.until(w.start("copy", "", p), over)
	if j.State != Failed || w.content("dst/film.mkv") != "absent" {
		t.Fatal("deux versions mélangées", j)
	}
}

func TestRedemarrage(t *testing.T) {
	for _, kind := range []string{"copy", "move"} {
		t.Run(kind, func(t *testing.T) {
			w := setup(t)
			big := random(3 << 20)
			w.write("src/jeu/a.bin", []byte("aaaa"))
			w.write("src/jeu/b.bin", []byte("bbbb"))
			w.write("src/jeu/c.bin", big)
			w.write("src/jeu/d.bin", []byte("dddd"))
			w.write("src/jeu/pris.bin", []byte("original"))
			w.srv.set(func(name string, at int64) error {
				if name == "c.bin" && at >= 2<<20 || name == "d.bin" || name == "pris.bin" {
					<-stuck
				}
				return nil
			})
			id := w.start(kind, "", filepath.Join(w.root, "src/jeu"))
			w.until(id, func(j Job) bool { return j.FilesDone == 2 && j.BytesDone > 2<<20 })
			// Quelqu'un pose un fichier pendant que DeckDrop est arrêté.
			w.write("dst/jeu/pris.bin", []byte("précieux"))

			w.srv.set(nil)
			w.crash()
			j := w.until(id, over)
			if w.content("dst/jeu/c.bin") != string(big) || w.content("dst/jeu/d.bin") != "dddd" || w.content("dst/jeu/a.bin") != "aaaa" {
				t.Fatal("copie incomplète", j)
			}
			if w.srv.total("a.bin") != 4 || w.srv.total("b.bin") != 4 {
				t.Fatal("fichiers déjà arrivés recopiés")
			}
			if w.content("dst/jeu/pris.bin") != "précieux" {
				t.Fatal("fichier écrasé")
			}
			if _, err := os.Stat(filepath.Join(w.root, "dst/jeu (1)")); err == nil {
				t.Fatal("dossier en double")
			}
			want := "absent"
			if kind == "copy" {
				want = "aaaa"
			}
			if w.content("src/jeu/a.bin") != want || w.content("src/jeu/pris.bin") != "original" {
				t.Fatal("source :", w.content("src/jeu/a.bin"), w.content("src/jeu/pris.bin"))
			}
			w.Cancel(id)
			w.clean("dst/jeu")
		})
	}
}

// Un gros fichier repart de la dernière position garantie sur le disque.
func TestRedemarrageAuMilieuDunFichier(t *testing.T) {
	w := setup(t)
	data := random(8 << 20)
	p := w.write("src/film.mkv", data)
	w.srv.set(func(_ string, at int64) error {
		if at >= 5<<20 {
			<-stuck
		}
		return nil
	})
	id := w.start("copy", "rename", p)
	w.until(id, func(j Job) bool { return j.BytesDone >= 5<<20 })
	time.Sleep(50 * time.Millisecond)
	w.Manager.mu.Lock()
	w.find(id).log.add(line{Saved: filepath.Join(w.root, "dst/film.mkv"), At: 4 << 20}) // ce que fait fill après un fsync
	w.Manager.mu.Unlock()
	before := w.srv.total("film.mkv")
	w.srv.set(nil)
	w.crash()
	j := w.until(id, over)
	if j.State != Done || w.content("dst/film.mkv") != string(data) || j.BytesDone != int64(len(data)) {
		t.Fatal(j)
	}
	if again := w.srv.total("film.mkv") - before; again != 4<<20 {
		t.Fatalf("%d octets relus", again)
	}
	w.clean("dst")
}

func TestPause(t *testing.T) {
	w := setup(t)
	data := random(8 << 20)
	slow := w.write("src/lent.bin", data)
	w.srv.set(func(name string, _ int64) error {
		if strings.HasPrefix(name, "lent") {
			time.Sleep(5 * time.Millisecond)
		}
		return nil
	})
	first, second := w.start("copy", "", slow), w.start("copy", "", w.write("src/lent 2.bin", data))
	w.until(first, func(j Job) bool { return j.BytesDone > 1<<20 })
	third := w.start("copy", "", w.write("src/petit.txt", []byte("vite")))
	if j := w.until(third, func(Job) bool { return true }); j.State != Queued {
		t.Fatal(j)
	}
	if err := w.Pause(first, true); err != nil {
		t.Fatal(err)
	}
	// La place libérée profite au suivant.
	if j := w.until(third, over); j.State != Done {
		t.Fatal(j)
	}
	at := w.until(first, func(j Job) bool { return j.Paused }).BytesDone
	time.Sleep(100 * time.Millisecond)
	if j := w.until(first, func(Job) bool { return true }); j.BytesDone > at+64<<10 || j.State.over() {
		t.Fatal("la pause n'arrête rien", at, j.BytesDone)
	}
	if err := w.Pause(first, false); err != nil {
		t.Fatal(err)
	}
	if j := w.until(first, over); j.State != Done || j.BytesDone != int64(len(data)) {
		t.Fatal(j)
	}
	if j := w.until(second, over); j.State != Done {
		t.Fatal(j)
	}
	if err := w.Pause(first, true); !errors.Is(err, ErrRequest) {
		t.Fatal("travail terminé mis en pause")
	}
}

// La pause survit à un redémarrage, et un travail en pause s'annule sans rien laisser.
func TestPauseRetrouvee(t *testing.T) {
	w := setup(t)
	p := w.write("src/film.mkv", random(4<<20))
	w.srv.set(func(_ string, at int64) error {
		if at >= 1<<20 {
			<-stuck
		}
		return nil
	})
	id := w.start("copy", "", p)
	w.until(id, func(j Job) bool { return j.BytesDone >= 1<<20 })
	if err := w.Pause(id, true); err != nil {
		t.Fatal(err)
	}
	w.crash()
	time.Sleep(100 * time.Millisecond)
	if j := w.until(id, func(j Job) bool { return j.Paused && !j.Waiting }); j.State.over() || j.BytesDone != 0 {
		t.Fatal(j)
	}
	w.Cancel(id)
	w.until(id, func(j Job) bool { return j.State == Cancelled })
	w.clean("dst")

	// Annulé en pleine copie puis en pause : ce n'est pas une erreur.
	w.srv.set(func(string, int64) error { time.Sleep(2 * time.Millisecond); return nil })
	id = w.start("copy", "", p)
	w.until(id, func(j Job) bool { return j.BytesDone > 0 })
	_ = w.Pause(id, true)
	w.Cancel(id)
	if j := w.until(id, over); j.State != Cancelled || len(j.Errors) > 0 {
		t.Fatal(j)
	}
	w.clean("dst")
}

func TestReessayerLesEchecs(t *testing.T) {
	w := setup(t)
	w.write("src/lot/bon.txt", []byte("bon"))
	bad := w.write("src/lot/mauvais.txt", []byte("mauvais"))
	w.srv.set(func(name string, _ int64) error {
		if name == "mauvais.txt" {
			return &fs.PathError{Op: "open", Path: bad, Err: fs.ErrPermission}
		}
		return nil
	})
	id := w.start("move", "", filepath.Join(w.root, "src/lot"))
	j := w.until(id, over)
	if j.State != Partial || len(j.Errors) != 1 || w.content("src/lot/mauvais.txt") != "mauvais" {
		t.Fatal(j)
	}
	w.srv.set(nil)
	if err := w.Retry(id, ""); err != nil {
		t.Fatal(err)
	}
	if j = w.until(id, over); j.State != Done || len(j.Errors) != 0 || w.content("dst/lot/mauvais.txt") != "mauvais" {
		t.Fatal(j)
	}
	if _, err := os.Stat(filepath.Join(w.root, "src/lot")); err == nil {
		t.Fatal("dossier d'origine encore là")
	}
	if err := w.Retry(id, ""); !errors.Is(err, ErrRequest) {
		t.Fatal("nouvel essai d'un travail réussi")
	}
	w.clean("dst/lot")
}

func TestServeurAbsentAuDemarrage(t *testing.T) {
	w := setup(t)
	p := w.write("src/a.txt", []byte("a"))
	w.srv.set(func(string, int64) error { <-stuck; return nil })
	id := w.start("copy", "", p)
	w.until(id, func(j Job) bool { return j.State == Running })
	w.srv.set(nil)
	open := w.opt.Open
	var missing sync.Mutex
	gone := true
	w.opt.Open = func(name string) (vfs.FS, int, error) {
		missing.Lock()
		defer missing.Unlock()
		if name == "srv" && gone {
			return nil, 0, errors.New("connexion inconnue")
		}
		return open(name)
	}
	w.crash()
	w.until(id, func(j Job) bool { return j.Waiting })
	missing.Lock()
	gone = false
	missing.Unlock()
	if j := w.until(id, over); j.State != Done || w.content("dst/a.txt") != "a" {
		t.Fatal(j)
	}
}

func TestJournalAbime(t *testing.T) {
	dir := t.TempDir()
	write := func(name, text string) { _ = os.WriteFile(filepath.Join(dir, name+".jsonl"), []byte(text), 0o600) }
	write("vide", "")
	write("faux", "n'importe quoi\n")
	write("coupe", `{"spec":{"kind":"copy","src":"deck","paths":["/a"],"dst":"deck","dir":"/b"}}`+"\n"+`{"item":"/a","target":"/b/a"}`+"\n"+`{"beg`)
	list := Load(dir)
	if len(list) != 1 || list[0].id != "coupe" || list[0].log.item("/a").target != "/b/a" {
		t.Fatal(list)
	}
	raw, _ := os.ReadFile(filepath.Join(dir, "coupe.jsonl"))
	if !bytes.HasSuffix(raw, []byte("\n")) || strings.Contains(string(raw), `"beg`) {
		t.Fatal(string(raw))
	}
}
