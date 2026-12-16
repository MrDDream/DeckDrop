package httpapi

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"encoding/base64"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/klauspost/compress/zstd"
	"github.com/ulikunitz/xz"

	"deckdrop/internal/jobs"
)

// Archives d'essai de github.com/bodgit/sevenzip (BSD-3) : aucune bibliothèque Go n'en crée.
const (
	seven       = "N3q8ryccAARTpfDIYgAAAAAAAAAgAAAAAAAAAMDMhcxiYXIKZm9vCgAAgTMHrjGYapZFTXUTjwzctMaE+1oPqd0uzZmXHJ6j4QB74vYCpg9q7Ktujb3oJ3hy4W538W7Jb5vgkQYVBSEqe1ACMsErIekjytgvhTh7gy6cjpHQfsAAABcGCAEJWgAHCwEAASMDAQEFXQAQAAAMZgoB3ZHz8QAA"
	sevenSecret = "N3q8ryccAAQZPwq/fQAAAAAAAAAgAAAAAAAAADfp0uy/yFjkFdadbTq6EDSfSOaTAACBMweuD87ysgwHsMPa919FipdTgilRmAEQAhLTPSSWedwNTLs1pIFAusGbXPphDu/LJSNENG45EQ990gX2H8aWbJqUvttxWjo0kngSGUx1uxodfPul72dl4+qZuzA/mOdWwQ4P3fgEgQAAABcGEAEJbQAHCwEAASMDAQEFXQAQAAAMdgoBVofKcwAA"                                                                                                     // noms visibles, contenu chiffré
	sevenHidden = "N3q8ryccAAQfQXHHwAAAAAAAAAAoAAAAAAAAALn7J1qgRMFFatX0e5vxiYNkCc0bOOTUmvi+KatqrtUARthD6ik2mQ2RgdM8A3HxtXiuzmUYq53Om8X6sE3kZ+A1br2Ylv2nvh3rUMcWgf1i+MC8UXkcAiQZme6XopM71m+OeNlu8lfFYkKp/EA4SKNOVdtinaYnj0Y6pRJQJhRTVRWX9XgSnN3fd0sFwKmndH7i0WMdM0gRC4Y6c4wSthZkV1kllHvYvgcInoSnXefRgKBVaQ34kCZCq0xo2g90+JSboO8XBiABCYCgAAcLAQABJAbxBwEKUwf0wep1D5nnYwyAlgoB8PBMOwAA" // noms chiffrés aussi
)

func TestFormats(t *testing.T) {
	e := setup(t)
	e.login()
	os.Mkdir(filepath.Join(e.home, "sortie"), 0o755)

	var plain bytes.Buffer
	w := tar.NewWriter(&plain)
	add := func(h tar.Header, text string) {
		h.Size = int64(len(text))
		if err := w.WriteHeader(&h); err != nil {
			t.Fatal(err)
		}
		io.WriteString(w, text)
	}
	add(tar.Header{Name: "app/", Typeflag: tar.TypeDir, Mode: 0o755}, "")
	add(tar.Header{Name: "app/été.txt", Typeflag: tar.TypeReg, Mode: 0o644}, "bonjour")
	add(tar.Header{Name: "app/lancer.sh", Typeflag: tar.TypeReg, Mode: 0o755}, "#!")
	add(tar.Header{Name: "app/lien", Typeflag: tar.TypeSymlink, Linkname: "/etc/passwd"}, "")
	add(tar.Header{Name: "../dehors.txt", Typeflag: tar.TypeReg, Mode: 0o644}, "x")
	w.Close()

	packers := map[string]func(io.Writer) (io.WriteCloser, error){
		"tar.gz":  func(w io.Writer) (io.WriteCloser, error) { return gzip.NewWriter(w), nil },
		"txz":     func(w io.Writer) (io.WriteCloser, error) { return xz.NewWriter(w) },
		"tar.zst": func(w io.Writer) (io.WriteCloser, error) { return zstd.NewWriter(w) },
	}
	check := func(format, text string) {
		t.Helper()
		j := e.extract(e.write("Mon.App-"+format[:3]+"."+format, text))
		dir := filepath.Join(e.home, "sortie", "Mon.App-"+format[:3])
		if j.FilesDone != 2 || j.Skipped != 1 || len(j.Errors) != 1 || content(filepath.Join(dir, "app/été.txt")) != "bonjour" {
			t.Errorf("%s : %+v", format, j)
		}
		if i, err := os.Stat(filepath.Join(dir, "app/lancer.sh")); err != nil || i.Mode()&0o100 == 0 {
			t.Errorf("%s : droit d'exécution perdu", format)
		}
		os.RemoveAll(dir)
	}
	check("tar", plain.String())
	for format, pack := range packers {
		var b bytes.Buffer
		p, err := pack(&b)
		if err != nil {
			t.Fatal(err)
		}
		p.Write(plain.Bytes())
		p.Close()
		check(format, b.String())
		// Coupée net : signalée, sans rien laisser derrière.
		if j := e.extract(e.write("coupe."+format, b.String()[:b.Len()/2])); j.State != jobs.Failed {
			t.Errorf("%s coupé : %+v", format, j)
		}
	}
	if content(filepath.Join(e.home, "dehors.txt")) != "absent" {
		t.Error("sortie du dossier")
	}

	decode := func(s string) string {
		b, err := base64.StdEncoding.DecodeString(s)
		if err != nil {
			t.Fatal(err)
		}
		return string(b)
	}
	if j := e.extract(e.write("essai.7z", decode(seven))); j.State != jobs.Done || j.FilesDone == 0 {
		t.Errorf("7z : %+v", j)
	}
	for name, text := range map[string]string{"secret.7z": decode(sevenSecret), "cache.7z": decode(sevenHidden), "faux.7z": "rien", "faux.tar.gz": "rien"} {
		j := e.extract(e.write(name, text))
		if j.State != jobs.Failed || len(j.Errors) != 1 || strings.HasPrefix(name, "faux") == strings.Contains(j.Errors[0], "mot de passe") {
			t.Errorf("%s : %+v", name, j)
		}
		if _, err := os.Stat(filepath.Join(e.home, "sortie", strings.SplitN(name, ".", 2)[0])); err == nil {
			t.Errorf("%s : dossier créé pour rien", name)
		}
	}
}
