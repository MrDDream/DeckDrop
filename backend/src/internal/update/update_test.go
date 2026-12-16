package update

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestDerniereVersion(t *testing.T) {
	hash := strings.Repeat("a", 64)
	base := "https://github.com/" + Repo + "/releases/download/v0.10.0/DeckDrop-v0.10.0.zip"
	release := func(tag, url, digest string) string {
		return `{"tag_name":"` + tag + `","html_url":"p","assets":[{"name":"notes.txt"},{"name":"DeckDrop-` + tag + `.zip","browser_download_url":"` + url + `","digest":"` + digest + `"}]}`
	}
	for name, c := range map[string]struct {
		status int
		body   string
		found  bool
		failed bool
	}{
		"plus récente":      {200, release("v0.10.0", base, "sha256:"+hash), true, false},
		"identique":         {200, release("v0.9.0", base, "sha256:"+hash), false, false},
		"plus ancienne":     {200, release("v0.8.9", base, "sha256:"+hash), false, false},
		"rien de publié":    {404, `{}`, false, false},
		"sans empreinte":    {200, release("v0.10.0", base, ""), false, true},
		"autre adresse":     {200, release("v0.10.0", "https://exemple.fr/a.zip", "sha256:"+hash), false, true},
		"limite atteinte":   {403, `{}`, false, true},
		"version illisible": {200, release("nightly", base, "sha256:"+hash), false, false},
	} {
		t.Run(name, func(t *testing.T) {
			s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.WriteHeader(c.status)
				w.Write([]byte(c.body))
			}))
			defer s.Close()
			u := New("0.9.0")
			u.api = s.URL
			got, err := u.latest(t.Context())
			if (got != nil) != c.found || (err != nil) != c.failed {
				t.Fatalf("obtenu %v, %v", got, err)
			}
			if got != nil && (got.Version != "0.10.0" || got.Hash != hash || got.URL != base) {
				t.Fatalf("version incorrecte : %+v", got)
			}
		})
	}
}
