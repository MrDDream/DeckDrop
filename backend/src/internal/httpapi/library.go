package httpapi

import (
	"bytes"
	"context"
	"image"
	"io"
	"io/fs"
	"net/http"
	"os"
	"slices"
	"sync"
	"time"

	"deckdrop/internal/clips"
	"deckdrop/internal/games"
	"deckdrop/internal/steam"
	"deckdrop/internal/vfs"
)

func (a *API) screenshots(w http.ResponseWriter, _ *http.Request) { reply(w, a.Games.Screenshots()) }

// reels garde les derniers en-têtes calculés : un lecteur vidéo demande le même clip morceau
// par morceau.
type reels struct {
	mu   sync.Mutex
	list []reel
}

type reel struct {
	dir   string
	stamp time.Time
	movie *clips.Movie
}

// movie ouvre un clip de Steam sous la forme d'un MP4. Rien si ce chemin n'en est pas un.
func (a *API) movie(source, p string) (vfs.Entry, *clips.Movie, error) {
	if source != "" && source != vfs.Deck {
		return vfs.Entry{}, nil, nil
	}
	c, name, ok := a.Games.Clip(p)
	if !ok {
		return vfs.Entry{}, nil, nil
	}
	info, err := os.Stat(c.Dir)
	if err != nil {
		return vfs.Entry{}, nil, err
	}
	a.reels.mu.Lock()
	defer a.reels.mu.Unlock()
	i := slices.IndexFunc(a.reels.list, func(r reel) bool { return r.dir == c.Dir && r.stamp.Equal(info.ModTime()) })
	if i < 0 {
		movie, err := clips.Open(c.Dir, c.Taken)
		if err != nil {
			return vfs.Entry{}, nil, err
		}
		a.reels.list = append(a.reels.list, reel{c.Dir, info.ModTime(), movie})
		if len(a.reels.list) > 4 {
			a.reels.list = a.reels.list[1:]
		}
		i = len(a.reels.list) - 1
	}
	movie := a.reels.list[i].movie
	return vfs.Entry{Name: name, Path: p, Size: movie.Size, Modified: c.Taken}, movie, nil
}

/* Jaquettes */

// maxCover laisse passer l'image dans une seule ligne vers le plugin, limitée à 1 Mo.
const (
	maxCover     = 640 << 10
	maxCoverSide = 2000
)

func (a *API) coverSet(w http.ResponseWriter, r *http.Request) {
	_ = http.NewResponseController(w).SetReadDeadline(time.Now().Add(time.Minute))
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxCover))
	if err != nil {
		fail(w, http.StatusRequestEntityTooLarge, "too_large", "image trop grosse")
		return
	}
	info, kind, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || (kind != "jpeg" && kind != "png") || info.Width > maxCoverSide || info.Height > maxCoverSide {
		fail(w, http.StatusUnsupportedMediaType, "no_preview", "image refusée")
		return
	}
	if kind == "jpeg" {
		kind = "jpg" // nom attendu par Steam
	}
	a.cover(w, r, func(app steam.App) error { return a.Steam.SetCover(r.Context(), app, data, kind) })
}

func (a *API) coverClear(w http.ResponseWriter, r *http.Request) {
	a.cover(w, r, func(app steam.App) error { return a.Steam.ClearCover(r.Context(), app) })
}

// cover demande le changement à Steam, puis attend de le voir : il écrit l'image après coup.
func (a *API) cover(w http.ResponseWriter, r *http.Request, do func(steam.App) error) {
	before, ok := a.game(w, r)
	if !ok {
		return
	}
	if err := do(steam.App{ID: before.App(), Steam: before.Steam}); err != nil {
		failWith(w, err)
		return
	}
	for range 8 {
		if now, _ := a.Games.Get(before.ID); now.Art != before.Art || r.Context().Err() != nil {
			break
		}
		time.Sleep(250 * time.Millisecond)
	}
	reply(w, map[string]bool{"ok": true})
}

/* Sauvegardes */

func (a *API) game(w http.ResponseWriter, r *http.Request) (games.Game, bool) {
	g, ok := a.Games.Get(r.PathValue("id"))
	if !ok {
		failWith(w, fs.ErrNotExist)
	}
	return g, ok
}

func (a *API) savesLook(w http.ResponseWriter, r *http.Request) {
	if g, ok := a.game(w, r); ok {
		reply(w, a.Saves.Look(r.Context(), g))
	}
}

func (a *API) savesFolder(w http.ResponseWriter, r *http.Request) {
	g, ok := a.game(w, r)
	if !ok {
		return
	}
	f, err := a.Saves.Folder(r.Context(), g, r.URL.Query().Get("path"))
	if err != nil {
		failWith(w, err)
		return
	}
	reply(w, f)
}

func (a *API) savesMake(w http.ResponseWriter, r *http.Request) {
	var body struct{ Folders []string }
	if !read(w, r, &body) {
		return
	}
	g, ok := a.game(w, r)
	if !ok {
		return
	}
	defer a.Inhibit.Hold()()
	// Fermer la page ne doit pas laisser le travail à moitié fait.
	b, err := a.Saves.Make(context.WithoutCancel(r.Context()), g, body.Folders)
	if err != nil {
		failWith(w, err)
		return
	}
	a.System.Invalidate()
	reply(w, b)
}

func (a *API) savesRestore(w http.ResponseWriter, r *http.Request) {
	var body struct{ Name string }
	if !read(w, r, &body) {
		return
	}
	g, ok := a.game(w, r)
	if !ok {
		return
	}
	defer a.Inhibit.Hold()()
	if err := a.Saves.Restore(context.WithoutCancel(r.Context()), g, body.Name); err != nil {
		failWith(w, err)
		return
	}
	a.System.Invalidate()
	reply(w, map[string]bool{"ok": true})
}
