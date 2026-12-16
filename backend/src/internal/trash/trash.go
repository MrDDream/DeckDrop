// Package trash utilise la corbeille standard de Linux, partagée avec le mode Bureau.
// Voir https://specifications.freedesktop.org/trash-spec/
package trash

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"time"

	"deckdrop/internal/files"
	"deckdrop/internal/vfs"
)

var ErrUnavailable = errors.New("pas de corbeille sur ce volume")

const stamp = "2006-01-02T15:04:05"

type Trash struct{ files *files.Files }

func New(f *files.Files) *Trash { return &Trash{f} }

type Item struct {
	ID      string    `json:"id"`
	Name    string    `json:"name"`
	From    string    `json:"from"`
	Deleted time.Time `json:"deleted"`
	Dir     bool      `json:"dir"`
	Size    int64     `json:"size"`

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

// List énumère les éléments, les plus récents d'abord.
func (t *Trash) List() []Item {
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
	for _, i := range t.List() {
		if i.ID == id {
			return i, nil
		}
	}
	return Item{}, fs.ErrNotExist
}

// Restore remet un élément à sa place, sans jamais écraser.
func (t *Trash) Restore(id string) error {
	item, err := t.find(id)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(item.From), 0o755); err != nil {
		return err
	}
	target, err := t.files.Locate(item.From)
	if err != nil {
		return err
	}
	if _, err := os.Lstat(target); err == nil {
		return fs.ErrExist
	}
	if err := os.Rename(filepath.Join(item.root, "files", item.key), target); err != nil {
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
	if err := removeAll(filepath.Join(item.root, "files", item.key)); err != nil {
		return err
	}
	return os.Remove(filepath.Join(item.root, "info", item.key+".trashinfo"))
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
