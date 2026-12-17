package httpapi

import (
	"encoding/json"
	"net/http"
	"slices"
	"strings"
	"time"

	"deckdrop/internal/jobs"
	"deckdrop/internal/vfs"
)

// maxTree borne la comparaison de deux dossiers : au-delà, la page n'en ferait rien de bon.
const maxTree = 100_000

// tree liste tous les fichiers d'un dossier, pour le comparer à un autre. Chaque ligne est
// [chemin relatif, taille, date en millisecondes] ; la dernière dit si tout a été lu.
func (a *API) tree(w http.ResponseWriter, r *http.Request) {
	source, root := r.URL.Query().Get("src"), r.URL.Query().Get("path")
	f, _, err := a.Source(source)
	if err == nil {
		if f == vfs.FS(a.Files) {
			root, err = a.Files.ResolveDir(root)
		} else {
			root, err = vfs.Clean(root)
		}
	}
	if err != nil {
		failSource(w, source, err)
		return
	}
	ctx := r.Context()
	first, err := f.List(ctx, root)
	if err != nil {
		failSource(w, source, err)
		return
	}
	w.Header().Set("Content-Type", "application/x-ndjson; charset=utf-8")
	out, flush := json.NewEncoder(w), http.NewResponseController(w)
	count, unread, last := 0, []string{}, time.Now()
	prefix := strings.TrimSuffix(root, "/") + "/"
	var walk func(list []vfs.Entry) bool
	walk = func(list []vfs.Entry) bool {
		for _, e := range list {
			rel := strings.TrimPrefix(e.Path, prefix)
			switch {
			case e.Link || e.Broken: // un lien n'est pas copié entre deux appareils
			case f == vfs.FS(a.Files) && slices.Contains(virtual, e.Path):
			case !e.Dir:
				if count == maxTree || ctx.Err() != nil {
					return false
				}
				count++
				if out.Encode([]any{rel, e.Size, e.Modified.UnixMilli()}) != nil {
					return false
				}
			default:
				children, err := f.List(ctx, e.Path)
				if err != nil {
					unread = append(unread, rel)
					continue
				}
				if !walk(children) {
					return false
				}
			}
			if time.Since(last) > 200*time.Millisecond {
				_ = flush.Flush()
				last = time.Now()
			}
		}
		return true
	}
	done := walk(first)
	if ctx.Err() == nil {
		_ = out.Encode(map[string]any{"done": done, "unread": unread})
	}
}

// archive liste le contenu d'une archive du Deck. Le mot de passe passe par le corps de la
// demande : une adresse peut être gardée quelque part.
func (a *API) archive(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Path     string
		Password jobs.Secret
	}
	if !read(w, r, &body) {
		return
	}
	f, _, err := a.Files.OpenFile(body.Path) // un fichier ordinaire, hors des réglages
	if err != nil {
		failWith(w, err)
		return
	}
	real := f.Name()
	f.Close()
	list, more, err := jobs.Contents(r.Context(), real, body.Password)
	if err != nil {
		failWith(w, err)
		return
	}
	reply(w, map[string]any{"entries": list, "more": more})
}

func (a *API) duplicates(start bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		found, err := a.Usage.Duplicates(r.URL.Query().Get("path"), start)
		if err != nil {
			failWith(w, err)
			return
		}
		reply(w, found)
	}
}
