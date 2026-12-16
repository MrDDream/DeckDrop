package secure

import (
	"crypto/tls"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"testing"
)

func TestHTTPetHTTPSsurLeMemePort(t *testing.T) {
	dir := t.TempDir()
	c, err := Certificate(dir, "steamdeck")
	if err != nil {
		t.Fatal(err)
	}
	again, err := Certificate(dir, "steamdeck")
	if err != nil || !again.Leaf.Equal(c.Leaf) {
		t.Fatal("certificat non conservé", err)
	}
	if info, _ := os.Stat(filepath.Join(dir, "certificat.pem")); info.Mode().Perm() != 0o600 {
		t.Fatal(info.Mode())
	}
	l, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	server := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.TLS != nil {
			io.WriteString(w, "chiffré")
		} else {
			io.WriteString(w, "clair")
		}
	})}
	done := make(chan error)
	go func() { done <- server.Serve(Listen(l, c)) }()

	// Un client qui se connecte sans rien dire ne doit gêner personne.
	mute, err := net.Dial("tcp4", l.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer mute.Close()
	client := &http.Client{Transport: &http.Transport{TLSClientConfig: &tls.Config{InsecureSkipVerify: true}}}
	for scheme, want := range map[string]string{"http": "clair", "https": "chiffré"} {
		r, err := client.Get(scheme + "://" + l.Addr().String())
		if err != nil {
			t.Fatal(err)
		}
		raw, _ := io.ReadAll(r.Body)
		r.Body.Close()
		if string(raw) != want {
			t.Fatalf("%s : %s", scheme, raw)
		}
	}
	server.Close()
	if err := <-done; err != http.ErrServerClosed {
		t.Fatal(err)
	}
	if _, err := net.Dial("tcp4", l.Addr().String()); err == nil {
		t.Fatal("port encore ouvert")
	}
}
