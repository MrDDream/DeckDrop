package httpapi

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"path"
	"slices"
	"strings"
	"time"
	"unicode"

	"golang.org/x/text/runes"
	"golang.org/x/text/transform"
	"golang.org/x/text/unicode/norm"

	"deckdrop/internal/diag"
	"deckdrop/internal/files"
	"deckdrop/internal/vfs"
)

const maxFound = 1000

// Dossiers fabriqués par le système : les parcourir n'apprend rien et peut ne pas finir.
var virtual = []string{"/proc", "/sys", "/dev"}

// fold met en minuscules et retire les accents, pour trouver « été » en tapant « ete ».
func fold(s string) string {
	out, _, err := transform.String(transform.Chain(norm.NFD, runes.Remove(runes.In(unicode.Mn)), norm.NFC), s)
	if err != nil {
		out = s
	}
	return strings.ToLower(out)
}

// matcher comprend plusieurs mots, tous exigés, et les jokers « * » et « ? ».
func matcher(query string) func(name string) bool {
	words := strings.Fields(fold(query))
	return func(name string) bool {
		name = fold(name)
		for _, w := range words {
			if strings.ContainsAny(w, "*?") {
				if ok, err := path.Match(w, name); err != nil || !ok {
					return false
				}
			} else if !strings.Contains(name, w) {
				return false
			}
		}
		return len(words) > 0
	}
}

// search parcourt un dossier et ses sous-dossiers. Chaque ligne de la réponse est un élément
// trouvé, envoyé aussitôt ; la dernière dit si tout a été vu. Fermer la page arrête tout.
func (a *API) search(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	source, root := q.Get("src"), q.Get("path")
	f, _, err := a.Source(source)
	if err == nil && f == vfs.FS(a.Files) {
		root, err = a.Files.ResolveDir(root)
	}
	if err != nil {
		failSource(w, source, err)
		return
	}
	match, hidden, ctx := matcher(q.Get("q")), q.Get("hidden") == "1", r.Context()
	first, err := f.List(ctx, root)
	if err != nil {
		failSource(w, source, err)
		return
	}
	w.Header().Set("Content-Type", "application/x-ndjson; charset=utf-8")
	out, flush := json.NewEncoder(w), http.NewResponseController(w)
	found, unread, last := 0, 0, time.Now()
	// Par niveaux : les résultats les plus proches arrivent d'abord.
	for level := [][]vfs.Entry{first}; len(level) > 0; {
		var next []string
		for _, entries := range level {
			for _, e := range entries {
				if !hidden && strings.HasPrefix(e.Name, ".") {
					continue
				}
				if match(e.Name) {
					if found == maxFound {
						_ = out.Encode(map[string]any{"done": true, "more": true, "unread": unread})
						return
					}
					found++
					if out.Encode(e) != nil {
						return
					}
				}
				if e.Dir && !e.Link && !(f == vfs.FS(a.Files) && slices.Contains(virtual, e.Path)) {
					next = append(next, e.Path)
				}
			}
		}
		level = nil
		for _, dir := range next {
			if ctx.Err() != nil {
				return
			}
			entries, err := f.List(ctx, dir)
			if err != nil {
				unread++ // un dossier interdit n'arrête pas la recherche
				continue
			}
			level = append(level, entries)
			if time.Since(last) > 150*time.Millisecond {
				_ = flush.Flush()
				last = time.Now()
			}
		}
	}
	_ = out.Encode(map[string]any{"done": true, "more": false, "unread": unread})
}

func (a *API) usage(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	report, err := a.Usage.Look(q.Get("path"), q.Get("again") == "1")
	if err != nil {
		failWith(w, err)
		return
	}
	reply(w, report)
}

// TrashDays sont les délais proposés. 0 : la corbeille ne se vide jamais seule.
var TrashDays = []int{0, 7, 30, 90}

func (a *API) trashAutoGet(w http.ResponseWriter, _ *http.Request) {
	reply(w, map[string]int{"days": a.TrashAge()})
}

func (a *API) trashAutoSet(w http.ResponseWriter, r *http.Request) {
	var body struct{ Days int }
	if !read(w, r, &body) {
		return
	}
	if !slices.Contains(TrashDays, body.Days) {
		fail(w, http.StatusBadRequest, "bad_request", "délai inconnu")
		return
	}
	if err := a.SetTrashAge(body.Days); err != nil {
		failWith(w, err)
		return
	}
	a.trashAutoGet(w, r)
}

// report décrit l'installation sans rien de personnel : ni nom de fichier, ni adresse, ni
// compte. La page le montre avant de l'enregistrer.
func (a *API) report(w http.ResponseWriter, _ *http.Request) {
	var b strings.Builder
	info := a.System.Info()
	say := func(format string, values ...any) { fmt.Fprintf(&b, format+"\n", values...) }
	say("DeckDrop %s", a.Version)
	say("%s", strings.Join(slices.DeleteFunc([]string{info.OS, info.Build, info.Model}, func(s string) bool { return s == "" }), " · "))
	say("")
	for i, v := range info.Volumes {
		kind := "interne"
		if !v.Internal {
			kind = fmt.Sprintf("externe %d", i)
		}
		say("Volume %s : %d Go libres sur %d, système de fichiers %s", kind, v.Free>>30, v.Total>>30, files.Kind(v.Path))
	}
	say("Mot de passe : %s", yes(a.Auth.Enabled()))
	say("Réglages dans le navigateur : %s", yes(a.InBrowser()))
	awake, _ := a.Inhibit.Status()
	say("Veille : %s", awake)
	types, secrets := a.Remotes.Describe()
	if len(types) == 0 {
		types = []string{"aucun"}
	}
	say("Serveurs : %s", strings.Join(types, ", "))

	say("")
	say("Derniers transferts avec erreurs")
	count := 0
	for _, e := range a.History.List() {
		if len(e.Errors) == 0 || count == 20 {
			continue
		}
		count++
		for _, problem := range e.Errors {
			// « nom : raison » : seule la raison compte.
			if at := strings.LastIndex(problem, " : "); at >= 0 { // le nom peut contenir « : »
				problem = problem[at+3:]
			}
			say("%s %s %s : %s", e.Ended.Format("2006-01-02 15:04"), e.Kind, e.State, diag.Clean(problem, secrets))
		}
	}
	if count == 0 {
		say("aucun")
	}
	say("")
	say("Journal")
	if a.Log != nil {
		for _, l := range a.Log.Lines() {
			say("%s", diag.Clean(l, append(secrets, a.Hostname)))
		}
	}
	reply(w, map[string]string{"text": b.String()})
}

func yes(on bool) string {
	if on {
		return "oui"
	}
	return "non"
}

// renamed fait suivre les favoris. Un échec n'annule pas le déplacement, déjà fait.
func (a *API) renamed(source, from, target, to string) error {
	if source == "" {
		source = vfs.Deck
	}
	if target == "" {
		target = vfs.Deck
	}
	if err := a.Favorites.Move(source, from, target, to); err != nil {
		return errors.Join(errors.New("favoris non mis à jour"), err)
	}
	return nil
}
