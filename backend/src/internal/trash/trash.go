// Package trash utilise la corbeille standard de Linux, partagée avec le mode Bureau.
// Voir https://specifications.freedesktop.org/trash-spec/
package trash

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"syscall"
	"time"

	"deckdrop/internal/files"
	"deckdrop/internal/vfs"
)

var ErrUnavailable = errors.New("pas de corbeille sur ce volume")

const stamp = "2006-01-02T15:04:05"

type Trash struct {
	files *files.Files

	mu        sync.Mutex
	sizes     map[string]int64 // taille des dossiers, par emplacement dans la corbeille
	measuring bool
}

func New(f *files.Files) *Trash { return &Trash{files: f, sizes: map[string]int64{}} }

type Item struct {
	ID      string    `json:"id"`
	Name    string    `json:"name"`
	From    string    `json:"from"`
	Deleted time.Time `json:"deleted"`
	Dir     bool      `json:"dir"`
	Size    int64     `json:"size"`
	// La taille d'un dossier arrive après un premier calcul.
	Measuring bool `json:"measuring,omitempty"`

	root, key string
}

// Put déplace un élément vers la corbeille de son volume.
func (t *Trash) Put(path string) error {
	full, err := t.files.Movable(path)
	if err != nil {
		return err
	}
	info, err := os.Lstat(full)
	if err != nil {
		return err
	}
	root, top, err := t.rootFor(filepath.Dir(full), info)
	if err != nil {
		return err
	}
	if vfs.Within(full, root) || vfs.Within(root, full) {
		return vfs.ErrProtected
	}
	for _, d := range []string{"files", "info"} {
		if err := os.MkdirAll(filepath.Join(root, d), 0o700); err != nil {
			return ErrUnavailable
		}
	}
	// La norme demande un chemin relatif sur les volumes amovibles.
	recorded := full
	if top != "" {
		recorded, _ = filepath.Rel(top, full)
	}
	content := fmt.Sprintf("[Trash Info]\nPath=%s\nDeletionDate=%s\n", (&url.URL{Path: recorded}).EscapedPath(), time.Now().Format(stamp))
	base := filepath.Base(full)
	for i := 0; i < 10000; i++ {
		key := base
		if i > 0 {
			key = vfs.Numbered(base, i, info.IsDir())
		}
		target := filepath.Join(root, "files", key)
		if _, err := os.Lstat(target); err == nil {
			continue
		}
		// La création exclusive du fichier d'information réserve le nom.
		note := filepath.Join(root, "info", key+".trashinfo")
		f, err := os.OpenFile(note, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
		if errors.Is(err, fs.ErrExist) {
			continue
		}
		if err != nil {
			return err
		}
		_, err = f.WriteString(content)
		if closeErr := f.Close(); err == nil {
			err = closeErr
		}
		if err == nil {
			err = os.Rename(full, target)
		}
		if err != nil {
			os.Remove(note)
			if errors.Is(err, syscall.EXDEV) {
				return ErrUnavailable
			}
			return err
		}
		return nil
	}
	return fs.ErrExist
}

func (t *Trash) home() string { return filepath.Join(t.files.Home, ".local/share/Trash") }

func device(info fs.FileInfo) uint64 { return uint64(info.Sys().(*syscall.Stat_t).Dev) }

func (t *Trash) rootFor(dir string, info fs.FileInfo) (root, top string, err error) {
	home, err := os.Stat(t.files.Home)
	if err != nil {
		return "", "", err
	}
	if device(info) == device(home) {
		return t.home(), "", nil
	}
	for dir != "/" {
		parent, err := os.Stat(filepath.Dir(dir))
		if err != nil {
			return "", "", err
		}
		if device(parent) != device(info) {
			return filepath.Join(dir, fmt.Sprintf(".Trash-%d", os.Getuid())), dir, nil
		}
		dir = filepath.Dir(dir)
	}
	return "", "", ErrUnavailable
}

func (t *Trash) roots() map[string]string {
	out := map[string]string{t.home(): ""}
	for _, v := range t.files.Volumes() {
		out[filepath.Join(v, fmt.Sprintf(".Trash-%d", os.Getuid()))] = v
	}
	return out
}

// List énumère les éléments, les plus récents d'abord. Les dossiers pas encore pesés le
// sont en arrière-plan.
func (t *Trash) List() []Item {
	out := t.items()
	t.mu.Lock()
	defer t.mu.Unlock()
	known := map[string]int64{}
	var todo []string
	for i := range out {
		if !out[i].Dir {
			continue
		}
		place := out[i].place()
		size, ok := t.sizes[place]
		if out[i].Size, out[i].Measuring = size, !ok; ok {
			known[place] = size
		} else {
			todo = append(todo, place)
		}
	}
	t.sizes = known // oublie ce qui a quitté la corbeille
	if len(todo) > 0 && !t.measuring {
		t.measuring = true
		go t.measure(todo)
	}
	return out
}

func (t *Trash) measure(places []string) {
	for _, p := range places {
		size := files.Weigh(p)
		t.mu.Lock()
		t.sizes[p] = size
		t.mu.Unlock()
	}
	t.mu.Lock()
	t.measuring = false
	t.mu.Unlock()
}

// place est l'endroit où l'élément attend dans la corbeille.
func (i Item) place() string { return filepath.Join(i.root, "files", i.key) }

func (t *Trash) items() []Item {
	out := []Item{}
	for root, top := range t.roots() {
		notes, _ := os.ReadDir(filepath.Join(root, "info"))
		for _, n := range notes {
			key, ok := strings.CutSuffix(n.Name(), ".trashinfo")
			if !ok {
				continue
			}
			info, err := os.Lstat(filepath.Join(root, "files", key))
			raw, err2 := os.ReadFile(filepath.Join(root, "info", n.Name()))
			if err != nil || err2 != nil {
				continue
			}
			from, deleted := parse(string(raw))
			if from == "" {
				continue
			}
			if !filepath.IsAbs(from) {
				from = filepath.Join(top, from)
			}
			sum := sha256.Sum256([]byte(root + "\x00" + key))
			item := Item{ID: hex.EncodeToString(sum[:12]), Name: filepath.Base(from), From: filepath.Clean(from), Deleted: deleted, Dir: info.IsDir(), root: root, key: key}
			if info.Mode().IsRegular() {
				item.Size = info.Size()
			}
			out = append(out, item)
		}
	}
	slices.SortFunc(out, func(a, b Item) int { return b.Deleted.Compare(a.Deleted) })
	return out
}

func parse(raw string) (from string, deleted time.Time) {
	for line := range strings.Lines(raw) {
		key, value, _ := strings.Cut(strings.TrimSpace(line), "=")
		switch key {
		case "Path":
			from, _ = url.PathUnescape(value)
		case "DeletionDate":
			deleted, _ = time.ParseInLocation(stamp, value, time.Local)
		}
	}
	return from, deleted
}

func (t *Trash) find(id string) (Item, error) {
	for _, i := range t.items() {
		if i.ID == id {
			return i, nil
		}
	}
	return Item{}, fs.ErrNotExist
}

// Taken renvoie les noms de ceux dont la place d'origine est prise.
func (t *Trash) Taken(ids []string) []string {
	names := []string{}
	for _, i := range t.items() {
		if !slices.Contains(ids, i.ID) {
			continue
		}
		if _, err := os.Lstat(i.From); err == nil {
			names = append(names, i.Name)
		}
	}
	return names
}

// Restore remet un élément à sa place, sans jamais écraser. both lui donne un autre nom si
// la place est prise.
func (t *Trash) Restore(id string, both bool) error {
	item, err := t.find(id)
	if err != nil {
		return err
	}
	dir := filepath.Dir(item.From)
	// Contrôle avant de recréer le dossier d'origine : le premier dossier qui existe encore
	// dit si l'emplacement est permis.
	for next := item.From; ; next = filepath.Dir(next) {
		if _, err := os.Stat(filepath.Dir(next)); errors.Is(err, fs.ErrNotExist) && filepath.Dir(next) != "/" {
			continue
		}
		if _, err := t.files.Locate(next); err != nil {
			return err
		}
		break
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	target, err := t.files.Locate(item.From)
	if err != nil {
		return err
	}
	for i := 1; ; i++ {
		if _, err := os.Lstat(target); errors.Is(err, fs.ErrNotExist) {
			break
		} else if err != nil {
			return err
		}
		if !both || i == 1000 {
			return fs.ErrExist
		}
		target = filepath.Join(filepath.Dir(target), vfs.Numbered(filepath.Base(item.From), i, item.Dir))
	}
	if err := os.Rename(item.place(), target); err != nil {
		return err
	}
	return os.Remove(filepath.Join(item.root, "info", item.key+".trashinfo"))
}

// Purge supprime définitivement un élément de la corbeille.
func (t *Trash) Purge(id string) error {
	item, err := t.find(id)
	if err != nil {
		return err
	}
	if err := removeAll(item.place()); err != nil {
		return err
	}
	return os.Remove(filepath.Join(item.root, "info", item.key+".trashinfo"))
}

// Expire supprime ce qui est dans la corbeille depuis plus longtemps que age.
func (t *Trash) Expire(age time.Duration) (count int) {
	for _, i := range t.items() {
		if i.Deleted.IsZero() || time.Since(i.Deleted) < age {
			continue // sans date, on ne sait pas : il reste
		}
		if err := t.Purge(i.ID); err != nil {
			log.Printf("corbeille : %v", err)
			continue
		}
		count++
	}
	return count
}

// removeAll vient aussi à bout des dossiers en lecture seule, fréquents avec Proton.
func removeAll(path string) error {
	err := os.RemoveAll(path)
	if err == nil {
		return nil
	}
	_ = filepath.WalkDir(path, func(p string, d fs.DirEntry, err error) error {
		if d != nil && d.IsDir() {
			_ = os.Chmod(p, 0o700)
		}
		return nil
	})
	return os.RemoveAll(path)
}
