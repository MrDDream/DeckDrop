package httpapi

import (
	"archive/zip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"deckdrop/internal/clips"
	"deckdrop/internal/favorites"
	"deckdrop/internal/files"
	"deckdrop/internal/jobs"
	"deckdrop/internal/upload"
	"deckdrop/internal/vfs"
)

// Source ouvre un emplacement : le Deck ou une connexion.
func (a *API) Source(name string) (vfs.FS, int, error) {
	if name == "" || name == vfs.Deck {
		return a.Files, 1, nil
	}
	f, err := a.Remotes.Get(name)
	if err != nil {
		return nil, 0, err
	}
	return f, f.Parallel, nil
}

// failRemote garde le message d'un serveur distant : il aide à corriger les réglages.
func failSource(w http.ResponseWriter, source string, err error) {
	if source == "" || source == vfs.Deck {
		failWith(w, err)
		return
	}
	known := []error{vfs.ErrPath, vfs.ErrName, vfs.ErrProtected, vfs.ErrUnsupported, fs.ErrExist, fs.ErrNotExist}
	for _, k := range known {
		if errors.Is(err, k) {
			failWith(w, err)
			return
		}
	}
	text := err.Error()
	code := "remote"
	if strings.Contains(text, "host key mismatch") || strings.Contains(text, "no key is pinned") {
		code = "host_key_changed"
	}
	log.Printf("connexion %s : %v", source, err)
	fail(w, http.StatusBadGateway, code, text)
}

type listing struct {
	Source  string      `json:"src"`
	Path    string      `json:"path"`
	Parent  string      `json:"parent,omitempty"`
	Entries []vfs.Entry `json:"entries"`
}

func (a *API) list(w http.ResponseWriter, r *http.Request) {
	source, dir := r.URL.Query().Get("src"), r.URL.Query().Get("path")
	f, _, err := a.Source(source)
	if err == nil && f == vfs.FS(a.Files) {
		dir, err = a.Files.ResolveDir(dir)
	}
	if err != nil {
		failSource(w, source, err)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), time.Minute)
	defer cancel()
	entries, err := f.List(ctx, dir)
	if err != nil {
		failSource(w, source, err)
		return
	}
	out := listing{Source: source, Path: path.Clean(dir), Entries: entries}
	if out.Path != "/" {
		out.Parent = path.Dir(out.Path)
	}
	reply(w, out)
}

func (a *API) system(w http.ResponseWriter, _ *http.Request) { reply(w, a.System.Info()) }

// size additionne le contenu d'un dossier ; s'arrête si la page est fermée.
func (a *API) size(w http.ResponseWriter, r *http.Request) {
	source := r.URL.Query().Get("src")
	f, _, err := a.Source(source)
	if err != nil {
		failSource(w, source, err)
		return
	}
	var bytes, count int64
	var walk func(p string) error
	walk = func(p string) error {
		if err := r.Context().Err(); err != nil {
			return err
		}
		entries, err := f.List(r.Context(), p)
		if err != nil {
			return err
		}
		for _, e := range entries {
			if e.Dir && !e.Link {
				_ = walk(e.Path) // un sous-dossier interdit n'annule pas le total
				continue
			}
			count++
			if !e.Link {
				bytes += e.Size
			}
		}
		return nil
	}
	if err := walk(r.URL.Query().Get("path")); err != nil {
		failSource(w, source, err)
		return
	}
	reply(w, map[string]int64{"bytes": bytes, "files": count})
}

type change struct {
	Source string `json:"src"`
	Path   string `json:"path"`
	Name   string `json:"name"`
}

func (a *API) change(w http.ResponseWriter, r *http.Request, do func(f vfs.FS, c change) error) {
	var c change
	if !read(w, r, &c) {
		return
	}
	f, _, err := a.Source(c.Source)
	if err == nil {
		err = vfs.CheckName(c.Name)
	}
	if err == nil {
		err = do(f, c)
	}
	if err != nil {
		failSource(w, c.Source, err)
		return
	}
	reply(w, map[string]bool{"ok": true})
}

func (a *API) mkdir(w http.ResponseWriter, r *http.Request) {
	a.change(w, r, func(f vfs.FS, c change) error { return f.Mkdir(r.Context(), path.Join(c.Path, c.Name)) })
}

func (a *API) newFile(w http.ResponseWriter, r *http.Request) {
	a.change(w, r, func(f vfs.FS, c change) error {
		return f.Create(r.Context(), path.Join(c.Path, c.Name), strings.NewReader(""), 0, time.Now(), false)
	})
}

func (a *API) rename(w http.ResponseWriter, r *http.Request) {
	a.change(w, r, func(f vfs.FS, c change) error {
		to := path.Join(path.Dir(c.Path), c.Name)
		if err := f.Rename(r.Context(), c.Path, to); err != nil {
			return err
		}
		if err := a.renamed(c.Source, c.Path, c.Source, to); err != nil {
			log.Print(err)
		}
		return nil
	})
}

func (a *API) jobList(w http.ResponseWriter, _ *http.Request) { reply(w, a.Jobs.List()) }

func (a *API) jobStart(w http.ResponseWriter, r *http.Request) {
	var s jobs.Spec
	if !readMax(w, r, &s, 8<<20) {
		return
	}
	if s.Src == SpoolSource || s.Dst == SpoolSource {
		failWith(w, jobs.ErrRequest)
		return
	}
	j, err := a.Jobs.Start(r.Context(), s)
	if err != nil {
		source := s.Src
		if source == vfs.Deck {
			source = s.Dst
		}
		if errors.As(err, new(*jobs.ConflictError)) || errors.Is(err, jobs.ErrRequest) {
			source = ""
		}
		failSource(w, source, err)
		return
	}
	reply(w, j)
}

func (a *API) jobCancel(w http.ResponseWriter, r *http.Request) {
	a.Jobs.Cancel(r.PathValue("id"))
	reply(w, map[string]bool{"ok": true})
}

func (a *API) jobAction(w http.ResponseWriter, r *http.Request) {
	id, err := r.PathValue("id"), jobs.ErrRequest
	switch r.PathValue("action") {
	case "pause":
		err = a.Jobs.Pause(id, true)
	case "resume":
		err = a.Jobs.Pause(id, false)
	case "retry":
		var body struct{ Password jobs.Secret }
		if r.ContentLength != 0 && !read(w, r, &body) {
			return
		}
		err = a.Jobs.Retry(id, body.Password)
	}
	if err != nil {
		failWith(w, err)
		return
	}
	reply(w, map[string]bool{"ok": true})
}

func (a *API) trashList(w http.ResponseWriter, _ *http.Request) { reply(w, a.Trash.List()) }

func (a *API) trashEach(w http.ResponseWriter, ids []string, do func(id string) error) {
	var first error
	for _, id := range ids {
		if err := do(id); err != nil && first == nil {
			first = err
		}
	}
	a.System.Invalidate()
	a.Games.Invalidate()
	if first != nil {
		failWith(w, first)
		return
	}
	reply(w, map[string]bool{"ok": true})
}

// trashRestore ne restaure rien si une place est prise, tant que la page n'a pas dit quoi
// faire : garder les deux, ou laisser ceux-là dans la corbeille.
func (a *API) trashRestore(w http.ResponseWriter, r *http.Request) {
	var body struct {
		IDs      []string
		Conflict string
	}
	if !readMax(w, r, &body, 8<<20) {
		return
	}
	if names := a.Trash.Taken(body.IDs); body.Conflict == "" && len(names) > 0 {
		failWith(w, &jobs.ConflictError{Names: names})
		return
	}
	a.trashEach(w, body.IDs, func(id string) error {
		err := a.Trash.Restore(id, body.Conflict == "rename")
		if body.Conflict == "skip" && errors.Is(err, fs.ErrExist) {
			return nil
		}
		return err
	})
}

func (a *API) trashPurge(w http.ResponseWriter, r *http.Request) {
	var body struct{ IDs []string }
	if !readMax(w, r, &body, 8<<20) {
		return
	}
	a.trashEach(w, body.IDs, a.Trash.Purge)
}

// Moved fait suivre les favoris d'un élément déplacé par un travail.
func (a *API) Moved(source, from, target, to string) {
	if err := a.renamed(source, from, target, to); err != nil {
		log.Print(err)
	}
}

func (a *API) favoriteList(w http.ResponseWriter, _ *http.Request) { reply(w, a.Favorites.List()) }

func (a *API) favoriteSet(w http.ResponseWriter, r *http.Request) {
	var body struct {
		favorites.Favorite
		On bool `json:"on"`
	}
	if !read(w, r, &body) {
		return
	}
	path, err := vfs.Clean(body.Path)
	if err == nil {
		body.Path = path
		err = a.Favorites.Set(body.Favorite, body.On)
	}
	if err != nil {
		failWith(w, err)
		return
	}
	reply(w, a.Favorites.List())
}

func (a *API) remoteDelete(w http.ResponseWriter, r *http.Request) {
	if a.InBrowser() {
		reply(w, map[string]bool{"ok": true}) // c'est le navigateur qui oublie sa connexion
		return
	}
	err := a.Remotes.Delete(r.PathValue("id"))
	if err == nil {
		err = a.Favorites.Forget(r.PathValue("id"))
	}
	if err != nil {
		failWith(w, err)
		return
	}
	reply(w, map[string]bool{"ok": true})
}

func (a *API) gameList(w http.ResponseWriter, _ *http.Request) { reply(w, a.Games.List()) }

func (a *API) gameImage(which string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		file, kind := a.Games.Image(which, r.PathValue("id"))
		if file == "" {
			http.NotFound(w, r)
			return
		}
		f, info, err := a.Files.OpenFile(file)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		defer f.Close()
		w.Header().Set("Content-Type", kind)
		w.Header().Set("Cache-Control", "private, max-age=3600")
		http.ServeContent(w, r, "", info.ModTime(), f)
	}
}

func attachment(w http.ResponseWriter, name string) {
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", "attachment; filename*=UTF-8''"+url.PathEscape(name))
}

// download envoie un fichier tel quel, ou un ZIP pour un dossier ou une sélection.
func (a *API) download(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	source, paths := q.Get("src"), q["path"]
	f, _, err := a.Source(source)
	if err == nil && len(paths) == 0 {
		err = vfs.ErrPath
	}
	if err != nil {
		failSource(w, source, err)
		return
	}
	entries := make([]vfs.Entry, len(paths))
	movies := map[string]*clips.Movie{}
	for i, p := range paths {
		e, movie, err := a.movie(source, p)
		if err != nil {
			failWith(w, err)
			return
		}
		if movie != nil {
			entries[i], movies[p] = e, movie
			continue
		}
		if entries[i], err = f.Stat(r.Context(), p); err != nil {
			failSource(w, source, err)
			return
		}
	}
	defer a.Inhibit.Hold()()
	first := entries[0]
	if movie := movies[first.Path]; movie != nil && len(entries) == 1 {
		content := movie.Reader()
		defer content.Close()
		attachment(w, first.Name)
		http.ServeContent(w, r, "", first.Modified, a.paced(r, content))
		return
	}
	if len(entries) == 1 && !first.Dir {
		a.downloadFile(w, r, source, f, first)
		return
	}
	name := first.Name
	if len(entries) > 1 {
		if name = path.Base(path.Dir(first.Path)); name == "/" {
			name = "DeckDrop"
		}
	}
	attachment(w, name+".zip")
	z := zip.NewWriter(w)
	var add func(e vfs.Entry, inside string, depth int) error
	add = func(e vfs.Entry, inside string, depth int) error {
		if err := r.Context().Err(); err != nil {
			return err
		}
		if e.Broken || (e.Dir && e.Link && depth > 0) {
			return nil // suivre les liens pourrait boucler
		}
		h := &zip.FileHeader{Name: inside, Modified: e.Modified}
		if e.Dir {
			h.Name += "/"
			if _, err := z.CreateHeader(h); err != nil {
				return err
			}
			children, err := f.List(r.Context(), e.Path)
			if err != nil {
				return err
			}
			for _, c := range children {
				if err := add(c, inside+"/"+c.Name, depth+1); err != nil {
					return err
				}
			}
			return nil
		}
		var in io.ReadCloser
		if movie := movies[e.Path]; movie != nil {
			in = movie.Reader()
		} else if in, err = f.Open(r.Context(), e.Path, 0); err != nil {
			return err
		}
		defer in.Close()
		out, err := z.CreateHeader(h) // sans compression : le réseau local est plus rapide que le processeur
		if err != nil {
			return err
		}
		_, err = io.Copy(out, a.Pace.Reader(r.Context(), in))
		return err
	}
	for _, e := range entries {
		if err = add(e, e.Name, 0); err != nil {
			break
		}
	}
	if err == nil {
		err = z.Close()
	}
	if err != nil {
		log.Printf("téléchargement interrompu : %v", err)
		panic(http.ErrAbortHandler) // le navigateur signale un échec au lieu d'un ZIP tronqué
	}
}

func (a *API) downloadFile(w http.ResponseWriter, r *http.Request, source string, f vfs.FS, e vfs.Entry) {
	if f == vfs.FS(a.Files) {
		file, info, err := a.Files.OpenFile(e.Path)
		if err != nil {
			failWith(w, err)
			return
		}
		defer file.Close()
		attachment(w, e.Name)
		var content io.ReadSeeker = file
		if limit, _ := a.Speed(); limit > 0 { // sans limite, le système envoie le fichier sans recopie
			content = a.paced(r, file)
		}
		http.ServeContent(w, r, "", info.ModTime(), content)
		return
	}
	var offset int64
	if from, ok := strings.CutPrefix(r.Header.Get("Range"), "bytes="); ok && strings.HasSuffix(from, "-") {
		if n, err := strconv.ParseInt(strings.TrimSuffix(from, "-"), 10, 64); err == nil && n > 0 && n < e.Size {
			offset = n
		}
	}
	in, err := f.Open(r.Context(), e.Path, offset)
	if err != nil {
		failSource(w, source, err)
		return
	}
	defer in.Close()
	attachment(w, e.Name)
	w.Header().Set("Accept-Ranges", "bytes")
	w.Header().Set("Last-Modified", e.Modified.UTC().Format(http.TimeFormat))
	w.Header().Set("Content-Length", strconv.FormatInt(e.Size-offset, 10))
	if offset > 0 {
		w.Header().Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", offset, e.Size-1, e.Size))
		w.WriteHeader(http.StatusPartialContent)
	}
	if n, err := io.Copy(w, a.Pace.Reader(r.Context(), in)); err != nil || n != e.Size-offset {
		panic(http.ErrAbortHandler)
	}
}

// relays retient la destination finale des envois vers un serveur distant.
type relays struct {
	mu   sync.Mutex
	list map[string]relay
}

type relay struct{ source, dir, conflict string }

func (a *API) uploadBegin(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Source string `json:"src"`
		upload.Request
	}
	if !read(w, r, &req) {
		return
	}
	if req.Source == "" || req.Source == vfs.Deck {
		state, err := a.Uploads.Begin(req.Request)
		if err != nil {
			failWith(w, err)
			return
		}
		reply(w, state)
		return
	}
	state, err := a.relayBegin(r.Context(), req.Source, req.Request)
	if err != nil {
		if errors.Is(err, upload.ErrExists) || errors.Is(err, upload.ErrSpace) || errors.Is(err, upload.ErrBusy) {
			failWith(w, err)
		} else {
			failSource(w, req.Source, err)
		}
		return
	}
	reply(w, state)
}

func (a *API) relayBegin(ctx context.Context, source string, req upload.Request) (upload.State, error) {
	f, _, err := a.Source(source)
	if err != nil {
		return upload.State{}, err
	}
	if err := vfs.CheckName(req.Name); err != nil {
		return upload.State{}, err
	}
	dir, err := vfs.Clean(req.Dir)
	if err != nil {
		return upload.State{}, err
	}
	if req.Sub != "" {
		for _, name := range strings.Split(req.Sub, "/") {
			if err := vfs.CheckName(name); err != nil {
				return upload.State{}, err
			}
			dir = path.Join(dir, name)
			if err := f.Mkdir(ctx, dir); err != nil && !errors.Is(err, fs.ErrExist) {
				return upload.State{}, err
			}
		}
	}
	if req.Conflict == "" || req.Conflict == upload.Fail {
		if _, err := f.Stat(ctx, path.Join(dir, req.Name)); err == nil {
			return upload.State{}, upload.ErrExists
		} else if !errors.Is(err, fs.ErrNotExist) {
			return upload.State{}, err
		}
	}
	sum := sha256.Sum256([]byte(source + "\x00" + dir))
	spool := filepath.Join(a.Spool, hex.EncodeToString(sum[:8]))
	if err := os.MkdirAll(spool, 0o700); err != nil {
		return upload.State{}, err
	}
	conflict := string(req.Conflict)
	if req.Conflict != upload.Replace {
		conflict = "rename" // ne jamais écraser un fichier apparu pendant l'envoi
	}
	req.Conflict, req.Sub = upload.Replace, ""
	state, err := a.Uploads.BeginIn(spool, req)
	if err != nil {
		return upload.State{}, err
	}
	a.relays.mu.Lock()
	if a.relays.list == nil {
		a.relays.list = map[string]relay{}
	}
	a.relays.list[state.ID] = relay{source, dir, conflict}
	a.relays.mu.Unlock()
	return state, nil
}

func (a *API) uploadFinish(w http.ResponseWriter, r *http.Request) {
	defer a.Inhibit.Hold()()
	id := r.PathValue("id")
	final, size, err := a.Uploads.Finish(id)
	if errors.Is(err, upload.ErrUnknown) {
		// Réponse perdue dans une coupure : la page redemande, le fichier est déjà en place.
		if answer, ok := a.finished.get(id); ok {
			reply(w, answer)
			return
		}
	}
	if err != nil {
		failWith(w, err)
		return
	}
	a.relays.mu.Lock()
	to, relayed := a.relays.list[id]
	delete(a.relays.list, id)
	a.relays.mu.Unlock()
	if relayed {
		// Le fichier est sur le Deck : la suite se fait sans le navigateur. Un dossier
		// par transfert évite que deux envois du même nom se marchent dessus.
		own, err := os.MkdirTemp(a.Spool, "pret-")
		if err != nil {
			failWith(w, err)
			return
		}
		ready := filepath.Join(own, filepath.Base(final))
		if err := os.Rename(final, ready); err != nil {
			os.RemoveAll(own)
			failWith(w, err)
			return
		}
		j, err := a.Jobs.Start(r.Context(), jobs.Spec{Kind: "copy", Src: SpoolSource, Paths: []string{ready}, Dst: to.source, Dir: to.dir, Conflict: to.conflict})
		if err != nil {
			failSource(w, to.source, err)
			return
		}
		reply(w, a.finished.keep(id, map[string]string{"job": j.ID}))
		return
	}
	a.System.Invalidate()
	a.Games.Invalidate()
	if a.Uploaded != nil {
		a.Uploaded(final, size)
	}
	reply(w, a.finished.keep(id, map[string]string{"path": final}))
}

const smallHeader = 1 << 20

// uploadBatch reçoit plusieurs petits fichiers d'un coup : une description en JSON,
// puis leurs contenus bout à bout.
func (a *API) uploadBatch(w http.ResponseWriter, r *http.Request) {
	id := r.URL.Query().Get("id")
	head, err := strconv.ParseInt(r.URL.Query().Get("head"), 10, 64)
	if err != nil || len(id) < 16 || len(id) > 64 || head <= 0 || head > smallHeader || r.ContentLength < head || r.ContentLength-head > upload.ChunkSize {
		failWith(w, upload.ErrRequest)
		return
	}
	data, ok := a.receive(w, r)
	if !ok {
		return
	}
	var list []upload.Small
	if json.Unmarshal(data[:head], &list) != nil || len(list) == 0 {
		failWith(w, upload.ErrRequest)
		return
	}
	// Réponse perdue dans une coupure : le lot redemandé est peut-être déjà en place,
	// ou encore en train de l'être.
	a.batches.Lock()
	defer a.batches.Unlock()
	if answer, ok := a.finished.get("lot-" + id); ok {
		reply(w, answer)
		return
	}
	placed, err := a.Uploads.Batch(list, data[head:])
	if err != nil {
		failWith(w, err)
		return
	}
	type result struct {
		Path  string `json:"path,omitempty"`
		Error string `json:"error,omitempty"`
	}
	out := []result{}
	for _, p := range placed {
		if p.Err != nil {
			_, code, _ := classify(p.Err)
			out = append(out, result{Error: code})
			continue
		}
		out = append(out, result{Path: p.Path})
		if a.Uploaded != nil {
			a.Uploaded(p.Path, p.Size)
		}
	}
	a.System.Invalidate()
	a.Games.Invalidate()
	reply(w, a.finished.keep("lot-"+id, map[string]any{"files": out}))
}

// finished retient un moment la réponse des envois terminés.
type finished struct {
	mu   sync.Mutex
	list map[string]answer
}

type answer struct {
	body any
	at   time.Time
}

func (f *finished) keep(id string, body any) any {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.list == nil {
		f.list = map[string]answer{}
	}
	for k, v := range f.list {
		if time.Since(v.at) > 15*time.Minute {
			delete(f.list, k)
		}
	}
	f.list[id] = answer{body, time.Now()}
	return body
}

func (f *finished) get(id string) (any, bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	a, ok := f.list[id]
	return a.body, ok
}

func (a *API) uploadCancel(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if err := a.Uploads.Cancel(id); err != nil && !errors.Is(err, upload.ErrUnknown) {
		failWith(w, err)
		return
	}
	a.relays.mu.Lock()
	delete(a.relays.list, id)
	a.relays.mu.Unlock()
	reply(w, map[string]bool{"ok": true})
}

// SpoolSource lit le dossier de passage, invisible depuis l'interface.
const SpoolSource = "spool"

// PrepareSpool crée le dossier de passage et le débarrasse des restes d'un arrêt
// brutal. Les envois partiels récents sont gardés : ils peuvent encore reprendre,
// comme les fichiers dont la copie vers un serveur va continuer.
func PrepareSpool(dir string, pending []jobs.Saved) error {
	if err := os.MkdirAll(filepath.Join(dir, ".vide"), 0o700); err != nil {
		return err
	}
	ready, _ := filepath.Glob(filepath.Join(dir, "pret-*"))
	for _, p := range ready {
		if !slices.ContainsFunc(pending, func(s jobs.Saved) bool {
			return s.Spec.Src == SpoolSource && filepath.Base(filepath.Dir(s.Spec.Paths[0])) == filepath.Base(p)
		}) {
			os.RemoveAll(p)
		}
	}
	old, _ := filepath.Glob(filepath.Join(dir, "*", "*"))
	partial, _ := filepath.Glob(filepath.Join(dir, "*", vfs.PartialPrefix+"*"))
	for _, p := range append(old, partial...) {
		if info, err := os.Lstat(p); err == nil && time.Since(info.ModTime()) > 7*24*time.Hour {
			os.RemoveAll(p)
		}
	}
	return nil
}

// ForgetJob efface le fichier de passage d'un transfert terminé.
func (a *API) ForgetJob(s jobs.Spec) {
	if s.Src != SpoolSource {
		return
	}
	if own := filepath.Dir(s.Paths[0]); strings.HasPrefix(filepath.Base(own), "pret-") {
		os.RemoveAll(own)
	}
}

// OpenAny est la version interne de Source, qui connaît aussi le dossier de passage.
func (a *API) OpenAny(name string) (vfs.FS, int, error) {
	if name == SpoolSource {
		f, err := files.New(a.Spool, filepath.Join(a.Spool, ".vide"))
		return f, 1, err
	}
	return a.Source(name)
}

func init() { _ = mime.AddExtensionType(".webmanifest", "application/manifest+json") }
