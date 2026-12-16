// Package update cherche une version plus récente du plugin sur GitHub. Il ne fait que
// la signaler : l'installation est faite par Decky, qui vérifie l'empreinte du ZIP.
package update

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Repo est le dépôt qui publie les versions.
const Repo = "MrDDream/DeckDrop"

const (
	every = 6 * time.Hour
	retry = 10 * time.Minute
)

type Release struct {
	Version string `json:"version"`
	URL     string `json:"url"`
	Hash    string `json:"hash"`
	Page    string `json:"page"`
}

type Checker struct {
	current string
	api     string // adresse de l'API, remplacée dans les tests

	mu    sync.Mutex
	next  time.Time
	found *Release
}

func New(version string) *Checker {
	return &Checker{current: version, api: "https://api.github.com"}
}

// simulate est remplie par la démo, qui n'interroge pas GitHub.
var simulate *Release

// Available renvoie la nouvelle version connue, ou rien. La recherche se fait en
// arrière-plan, et seulement quand quelqu'un regarde le panneau.
func (c *Checker) Available() *Release {
	if simulate != nil {
		return simulate
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	// DECKDROP_SANS_MAJ évite que les tests interrogent GitHub.
	if _, ok := parse(c.current); ok && os.Getenv("DECKDROP_SANS_MAJ") == "" && time.Now().After(c.next) {
		c.next = time.Now().Add(retry)
		go c.refresh()
	}
	return c.found
}

func (c *Checker) refresh() {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	found, err := c.latest(ctx)
	if err != nil {
		log.Printf("recherche de mise à jour : %v", err)
		return // nouvel essai plus tard
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.found, c.next = found, time.Now().Add(every)
}

func (c *Checker) latest(ctx context.Context) (*Release, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.api+"/repos/"+Repo+"/releases/latest", nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "DeckDrop")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound {
		return nil, nil // aucune version publiée pour l'instant
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("réponse %s", resp.Status)
	}
	var body struct {
		Tag    string `json:"tag_name"`
		Page   string `json:"html_url"`
		Assets []struct {
			Name   string `json:"name"`
			URL    string `json:"browser_download_url"`
			Digest string `json:"digest"`
		} `json:"assets"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&body); err != nil {
		return nil, err
	}
	if !newer(body.Tag, c.current) {
		return nil, nil
	}
	for _, a := range body.Assets {
		hash, ok := strings.CutPrefix(a.Digest, "sha256:")
		// Sans empreinte, Decky installerait le fichier sans pouvoir le vérifier.
		if !ok || len(hash) != 64 || !strings.HasPrefix(a.Name, "DeckDrop-") || !strings.HasSuffix(a.Name, ".zip") ||
			!strings.HasPrefix(a.URL, "https://github.com/"+Repo+"/releases/download/") {
			continue
		}
		return &Release{Version: strings.TrimPrefix(body.Tag, "v"), URL: a.URL, Hash: hash, Page: body.Page}, nil
	}
	return nil, errors.New("version publiée sans ZIP vérifiable")
}

var shape = regexp.MustCompile(`^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})$`)

func parse(v string) (out [3]int, ok bool) {
	m := shape.FindStringSubmatch(v)
	if m == nil {
		return out, false
	}
	for i := range out {
		out[i], _ = strconv.Atoi(m[i+1])
	}
	return out, true
}

func newer(a, b string) bool {
	x, ok1 := parse(a)
	y, ok2 := parse(b)
	if !ok1 || !ok2 {
		return false
	}
	for i := range x {
		if x[i] != y[i] {
			return x[i] > y[i]
		}
	}
	return false
}
