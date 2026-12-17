// Package saves met de côté les sauvegardes d'un jeu dans une archive, et les remet en place.
package saves

import (
	"archive/zip"
	"cmp"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"deckdrop/internal/files"
	"deckdrop/internal/games"
	"deckdrop/internal/vfs"
)

var (
	ErrNothing = errors.New("aucun fichier à sauvegarder dans ces dossiers")
	ErrArchive = errors.New("cette archive n'est pas une sauvegarde DeckDrop lisible")
	ErrMissing = errors.New("le dossier du jeu est introuvable, lance-le une fois")
	ErrPlaying = errors.New("ce jeu est en cours, ferme-le d'abord")
	ErrRoom    = errors.New("espace libre insuffisant")
)

const (
	notes    = "deckdrop.json" // décrit l'archive, à sa racine
	stamp    = "2006-01-02 15.04.05"
	maxNotes = 1 << 20
)

type Store struct {
	files   *files.Files
	path    string
	playing func(app uint32) bool

	mu     sync.Mutex
	chosen map[string][]string // dossiers retenus pour chaque jeu, voir places.encode

	work sync.Mutex // une sauvegarde ou restauration à la fois
}

func Open(dir string, f *files.Files, playing func(app uint32) bool) (*Store, error) {
	s := &Store{files: f, path: filepath.Join(dir, "sauvegardes.json"), playing: playing, chosen: map[string][]string{}}
	raw, err := os.ReadFile(s.path)
	if errors.Is(err, fs.ErrNotExist) {
		return s, nil
	}
	if err == nil {
		err = json.Unmarshal(raw, &s.chosen)
	}
	if err != nil { // ce ne sont que des préférences : elles se redonnent
		log.Printf("dossiers de sauvegarde oubliés : %v", err)
		s.chosen = map[string][]string{}
	}
	return s, nil
}

func (s *Store) remember(game string, list []string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.chosen[game] = list
	raw, err := json.MarshalIndent(s.chosen, "", "  ")
	if err != nil {
		return err
	}
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, s.path)
}

// manifest accompagne les fichiers : il dit où les remettre, même si le jeu a changé de volume.
type manifest struct {
	Game    string       `json:"game"`
	ID      string       `json:"id"`
	Created time.Time    `json:"created"`
	Auto    bool         `json:"auto,omitempty"` // faite juste avant une restauration
	Folders []keptFolder `json:"folders"`
}

type keptFolder struct {
	Inside string `json:"inside"` // dossier dans l'archive
	Place  string `json:"place"`  // voir places.encode
}

type Backup struct {
	Name    string    `json:"name"`
	Path    string    `json:"path"`
	Size    int64     `json:"size"`
	Created time.Time `json:"created"`
	Auto    bool      `json:"auto,omitempty"`
}

type Look struct {
	Folders []Folder `json:"folders"`
	Backups []Backup `json:"backups"`
	Dir     string   `json:"dir"`
	Playing bool     `json:"playing"`
}

// Dir est le dossier des sauvegardes d'un jeu. Il n'est créé qu'à la première.
func (s *Store) Dir(g games.Game) string {
	name := strings.Trim(strings.Map(func(c rune) rune {
		if c < ' ' || strings.ContainsRune(`/\:*?"<>|`, c) { // interdits sur une carte exFAT
			return ' '
		}
		return c
	}, g.Name), " .")
	name = strings.Join(strings.Fields(name), " ")
	if len(name) > 150 {
		name = strings.ToValidUTF8(name[:150], "")
	}
	return filepath.Join(s.files.Home, "DeckDrop", cmp.Or(name, g.ID))
}

// Look décrit les dossiers connus ou probables d'un jeu, et ses sauvegardes déjà faites.
func (s *Store) Look(ctx context.Context, g games.Game) Look {
	s.mu.Lock()
	chosen, known := s.chosen[g.ID]
	s.mu.Unlock()
	out := Look{Folders: s.candidates(ctx, g), Backups: s.backups(g), Dir: s.Dir(g), Playing: s.playing(g.App())}
	if !known {
		return out
	}
	for i := range out.Folders {
		out.Folders[i].Chosen = false
	}
	p := newPlaces(s.files, g)
	for _, code := range chosen {
		dir, err := p.decode(code)
		if err != nil {
			continue
		}
		if i := slices.IndexFunc(out.Folders, func(f Folder) bool { return f.Path == dir }); i >= 0 {
			out.Folders[i].Chosen = true
		} else if _, err := s.files.ResolveDir(dir); err == nil {
			f := s.describe(ctx, p, dir)
			f.Chosen = true
			out.Folders = append(out.Folders, f)
		}
	}
	return out
}

func (s *Store) backups(g games.Game) []Backup {
	out := []Backup{}
	dir := s.Dir(g)
	items, _ := os.ReadDir(dir)
	for _, item := range items {
		info, err := item.Info()
		if err != nil || !info.Mode().IsRegular() || !strings.EqualFold(filepath.Ext(item.Name()), ".zip") {
			continue
		}
		full := filepath.Join(dir, item.Name())
		z, err := zip.OpenReader(full)
		if err != nil {
			continue
		}
		if m, err := readNotes(&z.Reader); err == nil {
			out = append(out, Backup{item.Name(), full, info.Size(), m.Created, m.Auto})
		}
		z.Close()
	}
	slices.SortFunc(out, func(a, b Backup) int { return b.Created.Compare(a.Created) })
	return out
}

func readNotes(z *zip.Reader) (manifest, error) {
	var m manifest
	in, err := z.Open(notes)
	if err != nil {
		return m, ErrArchive
	}
	defer in.Close()
	raw, err := io.ReadAll(io.LimitReader(in, maxNotes))
	if err != nil || json.Unmarshal(raw, &m) != nil || len(m.Folders) == 0 {
		return m, ErrArchive
	}
	return m, nil
}

// Folder vérifie un dossier choisi à la main.
func (s *Store) Folder(ctx context.Context, g games.Game, dir string) (Folder, error) {
	real, err := s.allowed(g, dir)
	if err != nil {
		return Folder{}, err
	}
	f := s.describe(ctx, newPlaces(s.files, g), real)
	f.Chosen = true
	return f, nil
}

// allowed refuse un dossier dont le remplacement casserait le Deck, et celui des sauvegardes.
func (s *Store) allowed(g games.Game, dir string) (string, error) {
	real, err := s.files.ResolveDir(dir)
	if err != nil {
		return "", err
	}
	return s.check(g, real)
}

// check vaut aussi pour un dossier qui n'existe pas encore.
func (s *Store) check(g games.Game, dir string) (string, error) {
	real, err := s.files.Movable(dir)
	if err != nil {
		return "", err
	}
	if vfs.Within(real, filepath.Dir(s.Dir(g))) {
		return "", vfs.ErrProtected
	}
	for _, f := range g.Folders { // le jeu entier n'est pas une sauvegarde
		if f.ID != "saves" && vfs.Within(f.Path, real) {
			return "", vfs.ErrProtected
		}
	}
	return real, nil
}

// Make crée une sauvegarde et retient les dossiers choisis pour la prochaine fois.
func (s *Store) Make(ctx context.Context, g games.Game, dirs []string) (Backup, error) {
	s.work.Lock()
	defer s.work.Unlock()
	p := newPlaces(s.files, g)
	var real, codes []string
	for _, d := range dirs {
		r, err := s.allowed(g, d)
		if err != nil {
			return Backup{}, err
		}
		if !slices.Contains(real, r) {
			real, codes = append(real, r), append(codes, p.encode(r))
		}
	}
	// Un dossier contenu dans un autre y est déjà.
	for i := len(real) - 1; i >= 0; i-- {
		if slices.ContainsFunc(real, func(o string) bool { return o != real[i] && vfs.Within(real[i], o) }) {
			real, codes = slices.Delete(real, i, i+1), slices.Delete(codes, i, i+1)
		}
	}
	b, err := s.pack(ctx, g, real, codes, false)
	if err == nil {
		err = s.remember(g.ID, codes)
	}
	return b, err
}

type packed struct {
	from, inside string
	info         fs.FileInfo
}

func (s *Store) pack(ctx context.Context, g games.Game, dirs, codes []string, auto bool) (Backup, error) {
	m := manifest{Game: g.Name, ID: g.ID, Created: time.Now().Truncate(time.Second), Auto: auto}
	var list []packed
	var size uint64
	count := 0
	for i, dir := range dirs {
		inside := fmt.Sprintf("%d/%s", i+1, filepath.Base(dir))
		m.Folders = append(m.Folders, keptFolder{inside, codes[i]})
		err := filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
			if err != nil {
				return err // une sauvegarde incomplète tromperait
			}
			if err := ctx.Err(); err != nil {
				return err
			}
			if !d.IsDir() && !d.Type().IsRegular() || s.files.Private(p) || strings.HasPrefix(d.Name(), vfs.PartialPrefix) {
				return nil
			}
			info, err := d.Info()
			if err != nil {
				return err
			}
			rel, _ := filepath.Rel(dir, p)
			list = append(list, packed{p, path.Join(inside, filepath.ToSlash(rel)), info})
			if !d.IsDir() {
				count++
				size += uint64(info.Size())
			}
			return nil
		})
		if err != nil {
			return Backup{}, err
		}
	}
	if count == 0 {
		return Backup{}, ErrNothing
	}
	dir := s.Dir(g)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return Backup{}, err
	}
	if room, err := s.files.Room(dir); err == nil && size > room {
		return Backup{}, ErrRoom
	}
	out, in := io.Pipe()
	go func() { in.CloseWithError(write(ctx, in, m, list)) }()
	name := fmt.Sprintf("%s %s", filepath.Base(dir), m.Created.Format(stamp))
	if auto {
		name += " auto"
	}
	target := filepath.Join(dir, name+".zip")
	for i := 1; ; i++ {
		if _, err := os.Lstat(target); errors.Is(err, fs.ErrNotExist) {
			break
		}
		target = filepath.Join(dir, vfs.Numbered(name+".zip", i, false))
	}
	err := s.files.Create(ctx, target, out, -1, m.Created, false)
	out.CloseWithError(io.ErrClosedPipe)
	if err == nil {
		err = s.files.Flush(dir)
	}
	if err != nil {
		return Backup{}, err
	}
	info, err := os.Stat(target)
	if err != nil {
		return Backup{}, err
	}
	return Backup{filepath.Base(target), target, info.Size(), m.Created, auto}, nil
}

func write(ctx context.Context, w io.Writer, m manifest, list []packed) error {
	z := zip.NewWriter(w)
	raw, err := json.MarshalIndent(m, "", "  ")
	if err != nil {
		return err
	}
	head, err := z.CreateHeader(&zip.FileHeader{Name: notes, Modified: m.Created, Method: zip.Deflate})
	if err == nil {
		_, err = head.Write(raw)
	}
	if err != nil {
		return err
	}
	for _, e := range list {
		if err := ctx.Err(); err != nil {
			return err
		}
		h := &zip.FileHeader{Name: e.inside, Modified: e.info.ModTime(), Method: zip.Deflate}
		h.SetMode(e.info.Mode())
		if e.info.IsDir() {
			h.Name, h.Method = h.Name+"/", zip.Store
			if _, err := z.CreateHeader(h); err != nil {
				return err
			}
			continue
		}
		out, err := z.CreateHeader(h)
		if err != nil {
			return err
		}
		in, err := os.Open(e.from)
		if err != nil {
			return err
		}
		_, err = io.Copy(out, in)
		in.Close()
		if err != nil {
			return err
		}
	}
	return z.Close()
}

// swap est un dossier à remplacer : le nouveau attend à côté, l'ancien y part.
type swap struct {
	target, fresh, old string
	kept               bool // l'ancien a bien été mis à côté
	placed             bool
}

// Restore remet une sauvegarde en place. Ce que le jeu a maintenant est d'abord sauvegardé.
func (s *Store) Restore(ctx context.Context, g games.Game, name string) (err error) {
	if err := vfs.CheckName(name); err != nil {
		return err
	}
	s.work.Lock()
	defer s.work.Unlock()
	if s.playing(g.App()) {
		return ErrPlaying
	}
	file, info, err := s.files.OpenFile(filepath.Join(s.Dir(g), name))
	if err != nil {
		return err
	}
	defer file.Close()
	z, err := zip.NewReader(file, info.Size())
	if err != nil {
		return ErrArchive
	}
	m, err := readNotes(z)
	if err != nil {
		return err
	}
	p := newPlaces(s.files, g)
	var list []*swap
	defer func() {
		for _, w := range list {
			if err := removeAll(w.fresh); err != nil {
				log.Printf("sauvegarde : %v", err)
			}
		}
	}()
	// Tout est extrait et vérifié avant de toucher au jeu.
	for _, f := range m.Folders {
		target, err := p.decode(f.Place)
		if err != nil {
			return err
		}
		parent := filepath.Dir(target)
		if err := s.parents(parent); err != nil {
			return err
		}
		if target, err = s.check(g, target); err != nil {
			return err
		}
		id := rand.Text()[:12]
		w := &swap{target: target, fresh: filepath.Join(filepath.Dir(target), vfs.PartialPrefix+id), old: filepath.Join(filepath.Dir(target), vfs.PartialPrefix+id+"-ancien")}
		list = append(list, w)
		if err := s.unpack(ctx, z, f.Inside, w.fresh); err != nil {
			return err
		}
	}
	var dirs, codes []string
	for i, w := range list {
		if found, err := os.Lstat(w.target); err == nil && found.IsDir() {
			dirs, codes = append(dirs, w.target), append(codes, m.Folders[i].Place)
		} else if err == nil {
			return vfs.ErrNotDir
		}
	}
	if len(dirs) > 0 {
		if _, err := s.pack(ctx, g, dirs, codes, true); err != nil && !errors.Is(err, ErrNothing) {
			return err
		}
	}
	if s.playing(g.App()) { // lancé pendant l'extraction
		return ErrPlaying
	}
	if err := exchange(list); err != nil {
		return err
	}
	for _, w := range list {
		if w.kept {
			if err := removeAll(w.old); err != nil {
				log.Printf("sauvegarde : %v", err)
			}
		}
	}
	return nil
}

// exchange met tous les nouveaux dossiers en place, ou remet les anciens.
func exchange(list []*swap) (err error) {
	defer func() {
		if err == nil {
			return
		}
		for _, w := range slices.Backward(list) {
			if w.placed {
				_ = os.Rename(w.target, w.fresh)
			}
			if w.kept {
				if back := os.Rename(w.old, w.target); back != nil {
					log.Printf("sauvegarde : l'ancien dossier est resté dans %s : %v", w.old, back)
				} else {
					w.kept = false
				}
			}
		}
	}()
	for _, w := range list {
		if err := os.Rename(w.target, w.old); err == nil {
			w.kept = true
		} else if !errors.Is(err, fs.ErrNotExist) {
			return err
		}
		if err := os.Rename(w.fresh, w.target); err != nil {
			return err
		}
		w.placed = true
	}
	return nil
}

// parents crée les dossiers qui manquent, seulement dans un endroit permis.
func (s *Store) parents(dir string) error {
	for up := dir; ; up = filepath.Dir(up) {
		if _, err := os.Lstat(up); err == nil {
			if _, err := s.files.ResolveDir(up); err != nil {
				return err
			}
			return os.MkdirAll(dir, 0o755)
		}
		if up == "/" {
			return fs.ErrNotExist
		}
	}
}

// unpack extrait un dossier de l'archive dans un nouveau dossier. Les sommes de contrôle
// sont vérifiées par la lecture.
func (s *Store) unpack(ctx context.Context, z *zip.Reader, inside, to string) error {
	if err := os.Mkdir(to, 0o755); err != nil {
		return err
	}
	var size uint64
	var list []*zip.File
	for _, f := range z.File {
		if strings.HasPrefix(f.Name, inside+"/") {
			list = append(list, f)
			size += f.UncompressedSize64
		}
	}
	if room, err := s.files.Room(to); err == nil && size > room {
		return ErrRoom
	}
	for _, f := range list {
		if err := ctx.Err(); err != nil {
			return err
		}
		rel := strings.TrimSuffix(strings.TrimPrefix(f.Name, inside+"/"), "/")
		if rel == "" {
			continue
		}
		for _, part := range strings.Split(rel, "/") {
			if vfs.CheckName(part) != nil {
				return ErrArchive
			}
		}
		target := filepath.Join(to, filepath.FromSlash(rel))
		if strings.HasSuffix(f.Name, "/") {
			if err := os.MkdirAll(target, 0o755); err != nil {
				return err
			}
			continue
		}
		if !f.Mode().IsRegular() {
			return ErrArchive
		}
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return err
		}
		if err := extract(f, target); err != nil {
			return err
		}
	}
	return nil
}

func extract(f *zip.File, target string) error {
	in, err := f.Open()
	if err != nil {
		return ErrArchive
	}
	defer in.Close()
	out, err := os.OpenFile(target, os.O_CREATE|os.O_EXCL|os.O_WRONLY, f.Mode().Perm()|0o600)
	if err != nil {
		return err
	}
	_, err = io.Copy(out, io.LimitReader(in, int64(f.UncompressedSize64)+1))
	if errors.Is(err, zip.ErrChecksum) || errors.Is(err, zip.ErrFormat) || errors.Is(err, io.ErrUnexpectedEOF) {
		err = ErrArchive
	}
	if err == nil {
		err = out.Sync()
	}
	if closeErr := out.Close(); err == nil {
		err = closeErr
	}
	if err == nil {
		_ = os.Chtimes(target, f.Modified, f.Modified)
	}
	return err
}

// removeAll vient aussi à bout des dossiers en lecture seule.
func removeAll(dir string) error {
	if os.RemoveAll(dir) == nil {
		return nil
	}
	_ = filepath.WalkDir(dir, func(p string, d fs.DirEntry, _ error) error {
		if d != nil && d.IsDir() {
			_ = os.Chmod(p, 0o700)
		}
		return nil
	})
	return os.RemoveAll(dir)
}
