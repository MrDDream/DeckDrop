package remote

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"deckdrop/internal/vfs"
)

func open(t *testing.T) (*Store, string) {
	t.Helper()
	dir := t.TempDir()
	s, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { // le serveur FTP limite le nombre de connexions
		for _, f := range s.open {
			if stop := f.fs.Features().Shutdown; stop != nil {
				_ = stop(context.Background())
			}
		}
	})
	return s, dir
}

// save accepte l'identité du serveur SFTP, comme le ferait l'utilisateur.
func save(t *testing.T, s *Store, c Config) Public {
	t.Helper()
	p, err := s.Save(context.Background(), c)
	var key *HostKeyError
	if errors.As(err, &key) {
		if key.Changed || !strings.HasPrefix(key.Fingerprint, "SHA256:") {
			t.Fatal(key)
		}
		c.HostKey = key.Key
		p, err = s.Save(context.Background(), c)
	}
	if err != nil {
		t.Fatal(err)
	}
	return p
}

type server struct {
	config Config
	dir    string
}

const secret = "secret-marin"

// Les serveurs viennent de tests/serveurs.yml : make test-serveurs
func servers(t *testing.T) map[string]server {
	if os.Getenv("DECKDROP_SERVEURS") == "" {
		t.Skip("serveurs de test non lancés")
	}
	return map[string]server{
		"sftp":   {Config{Type: "sftp", Host: "127.0.0.1", Port: 12022, User: "marin", Password: secret}, "/partage"},
		"ftp":    {Config{Type: "ftp", Host: "127.0.0.1", Port: 12021, User: "marin", Password: secret}, "/"},
		"ftps":   {Config{Type: "ftp", Host: "127.0.0.1", Port: 12021, User: "marin", Password: secret, TLS: "explicit", Insecure: true}, "/"},
		"smb":    {Config{Type: "smb", Host: "127.0.0.1", Port: 12445, User: "marin", Password: secret}, "/partage"},
		"webdav": {Config{Type: "webdav", URL: "http://127.0.0.1:12080", User: "marin", Password: secret}, "/"},
		"s3":     {Config{Type: "s3", URL: "http://127.0.0.1:12900", User: "marin", Password: secret, Region: "us-east-1"}, "/seau"},
	}
}

func TestServeurs(t *testing.T) {
	for name, srv := range servers(t) {
		t.Run(name, func(t *testing.T) {
			ctx := context.Background()
			s, dir := open(t)
			p := save(t, s, srv.config)
			if p.Password != "" || !p.HasPassword {
				t.Fatal("mot de passe exposé")
			}
			if info, _ := os.Stat(filepath.Join(dir, "connexions.json")); info.Mode().Perm() != 0o600 {
				t.Fatal(info.Mode())
			}
			s, err := Open(dir) // comme après un redémarrage
			if err != nil {
				t.Fatal(err)
			}
			f, err := s.Get(p.ID)
			if err != nil {
				t.Fatal(err)
			}
			must := func(err error) {
				t.Helper()
				if err != nil {
					t.Fatal(err)
				}
			}
			if srv.dir == "/seau" {
				if err := f.Mkdir(ctx, srv.dir); err != nil && !errors.Is(err, fs.ErrExist) {
					t.Fatal(err)
				}
			}
			base := path.Join(srv.dir, "essai "+time.Now().Format("150405.000"))
			must(f.Mkdir(ctx, base))
			file := path.Join(base, "été #1.txt")
			read := func(p string, offset int64) string {
				t.Helper()
				r, err := f.Open(ctx, p, offset)
				must(err)
				defer r.Close()
				raw, err := io.ReadAll(r)
				must(err)
				return string(raw)
			}
			create := func(p, text string, replace bool) error {
				return f.Create(ctx, p, strings.NewReader(text), int64(len(text)), time.Now(), replace)
			}
			must(create(file, "bonjour", false))
			if err := create(file, "autre", false); !errors.Is(err, fs.ErrExist) {
				t.Fatal("écrasement sans accord :", err)
			}
			must(create(file, "remplacé", true))
			if got := read(file, 0); got != "remplacé" {
				t.Fatal(got)
			}
			if got := read(file, 4); got != "lacé" {
				t.Fatal(got)
			}
			// Un envoi coupé ne doit laisser aucune trace, ni toucher l'ancien fichier.
			broken := io.MultiReader(strings.NewReader("début"), errReader{})
			if err := f.Create(ctx, file, broken, 5000, time.Now(), true); err == nil {
				t.Fatal("envoi coupé accepté")
			}
			if got := read(file, 0); got != "remplacé" {
				t.Fatal("ancien fichier abîmé :", got)
			}
			must(f.Rename(ctx, file, path.Join(base, "b.txt")))
			must(f.Mkdir(ctx, path.Join(base, "dossier")))
			must(create(path.Join(base, "dossier/c"), "c", false))
			if err := f.Rename(ctx, path.Join(base, "b.txt"), path.Join(base, "dossier")); !errors.Is(err, fs.ErrExist) {
				t.Fatal(err)
			}
			err = f.Rename(ctx, path.Join(base, "dossier"), path.Join(base, "renommé"))
			moved := "renommé"
			if name == "s3" {
				if !errors.Is(err, vfs.ErrUnsupported) {
					t.Fatal(err)
				}
				moved = "dossier"
			} else {
				must(err)
			}
			list, err := f.List(ctx, base)
			must(err)
			if len(list) != 2 || list[0].Name != moved || !list[0].Dir || list[1].Name != "b.txt" || list[1].Size != int64(len("remplacé")) {
				t.Fatalf("%+v", list)
			}
			if _, err := f.Stat(ctx, path.Join(base, "absent")); !errors.Is(err, fs.ErrNotExist) {
				t.Fatal(err)
			}
			must(f.DeleteFile(ctx, path.Join(base, moved, "c")))
			must(f.Rmdir(ctx, path.Join(base, moved)))
			must(f.DeleteFile(ctx, path.Join(base, "b.txt")))
			must(f.Rmdir(ctx, base))
		})
	}
}

type errReader struct{}

func (errReader) Read([]byte) (int, error) { return 0, errors.New("coupure") }

func TestMauvaisMotDePasse(t *testing.T) {
	for name, srv := range servers(t) {
		s, _ := open(t)
		c := srv.config
		c.Password = "faux"
		_, err := s.Save(context.Background(), c)
		var key *HostKeyError
		if errors.As(err, &key) {
			c.HostKey = key.Key
			_, err = s.Save(context.Background(), c)
		}
		if err == nil || len(s.List()) != 0 {
			t.Errorf("%s : mauvais mot de passe enregistré", name)
		}
		t.Logf("%s : %v", name, err)
	}
}

func TestIdentiteSFTPModifiee(t *testing.T) {
	srv := servers(t)["sftp"]
	s, dir := open(t)
	p := save(t, s, srv.config)
	// Une autre clé valide, comme si le serveur avait été remplacé.
	other := "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8g"
	path := filepath.Join(dir, "connexions.json")
	raw, _ := os.ReadFile(path)
	os.WriteFile(path, []byte(strings.Replace(string(raw), p.HostKey, other, 1)), 0o600)
	s, _ = Open(dir)
	if f, err := s.Get(p.ID); err == nil {
		if _, err = f.List(context.Background(), "/"); err == nil {
			t.Fatal("serveur à l'identité modifiée accepté")
		}
	}
	c := p.Config
	c.HostKey = other
	var key *HostKeyError
	if _, err := s.Save(context.Background(), c); !errors.As(err, &key) || !key.Changed {
		t.Fatal(err)
	}
}

func TestSecretNonRedirige(t *testing.T) {
	s, _ := open(t)
	s.list = []Config{{ID: "x", Type: "ftp", Host: "a", User: "u", Password: "p"}}
	if _, err := s.Save(context.Background(), Config{ID: "x", Type: "ftp", Host: "pirate", User: "u"}); !errors.Is(err, ErrSecret) {
		t.Fatal(err)
	}
}

func TestReglagesInvalides(t *testing.T) {
	s, _ := open(t)
	for _, c := range []Config{{}, {Type: "local", Host: "x"}, {Type: "sftp"}, {Type: "webdav", URL: "file:///etc"}, {Type: "ftp", Host: "a/b"}, {Type: "s3"}, {Type: "ftp", Host: "a", TLS: "x"}} {
		if _, err := s.Save(context.Background(), c); !errors.Is(err, ErrInvalid) {
			t.Errorf("%+v : %v", c, err)
		}
	}
}
