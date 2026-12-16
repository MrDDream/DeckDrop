// Package upload reçoit des fichiers par morceaux, avec reprise après coupure.
//
// Les données arrivent dans un fichier partiel voisin de la destination, dont le
// nom dépend du fichier envoyé. Relancer le même envoi reprend donc où il s'était
// arrêté, même après un redémarrage du plugin.
package upload

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"hash/crc32"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"

	"deckdrop/internal/files"
	"deckdrop/internal/vfs"
)

const (
	ChunkSize = 8 << 20
	staleAge  = 7 * 24 * time.Hour
	reserve   = 64 << 20 // marge laissée libre sur le volume
)

type Conflict string

const (
	Fail    Conflict = "fail"
	Replace Conflict = "replace"
	Rename  Conflict = "rename"
)

var (
	ErrExists   = errors.New("un fichier porte déjà ce nom")
	ErrTarget   = errors.New("la destination existe et n'est pas un fichier ordinaire")
	ErrUnknown  = errors.New("envoi inconnu")
	ErrBusy     = errors.New("cet envoi est déjà en cours")
	ErrOffset   = errors.New("position inattendue")
	ErrChecksum = errors.New("données altérées pendant le transfert")
	ErrSize     = errors.New("taille incorrecte")
	ErrSpace    = errors.New("espace libre insuffisant")
	ErrRequest  = errors.New("demande d'envoi invalide")
)

type Request struct {
	Dir      string   `json:"dir"`
	Sub      string   `json:"sub"` // sous-dossiers à créer au besoin, « a/b »
	Name     string   `json:"name"`
	Size     int64    `json:"size"`
	Modified int64    `json:"modified"` // millisecondes Unix
	Conflict Conflict `json:"conflict"`
}

type State struct {
	ID     string `json:"id"`
	Offset int64  `json:"offset"`
	Chunk  int    `json:"chunk"`
}

type session struct {
	mu      sync.Mutex
	done    bool
	req     Request
	dir     string
	partial string
	offset  int64
}

type Manager struct {
	files *files.Files
	mu    sync.Mutex
	open  map[string]*session
}

func New(f *files.Files) *Manager {
	return &Manager{files: f, open: map[string]*session{}}
}

// Begin prépare un envoi ou retrouve un envoi interrompu.
func (m *Manager) Begin(req Request) (State, error) {
	if err := check(&req); err != nil {
		return State{}, err
	}
	dir, err := m.files.ResolveDir(req.Dir)
	if err != nil {
		return State{}, err
	}
	if dir, err = m.subfolders(dir, req.Sub); err != nil {
		return State{}, err
	}
	return m.BeginIn(dir, req)
}

func check(req *Request) error {
	if err := vfs.CheckName(req.Name); err != nil {
		return err
	}
	if req.Conflict == "" {
		req.Conflict = Fail
	}
	if req.Size < 0 || (req.Conflict != Fail && req.Conflict != Replace && req.Conflict != Rename) {
		return ErrRequest
	}
	return nil
}

func (m *Manager) subfolders(dir, sub string) (string, error) {
	if sub == "" {
		return dir, nil
	}
	for _, name := range strings.Split(sub, "/") {
		if err := vfs.CheckName(name); err != nil {
			return "", err
		}
		next := filepath.Join(dir, name)
		if err := os.Mkdir(next, 0o755); err != nil && !errors.Is(err, fs.ErrExist) {
			return "", err
		}
		// Un lien symbolique existant est suivi, avec les mêmes contrôles d'accès.
		real, err := m.files.ResolveDir(next)
		if err != nil {
			return "", err
		}
		dir = real
	}
	return dir, nil
}

// BeginIn prépare un envoi dans un dossier déjà vérifié par l'appelant.
func (m *Manager) BeginIn(dir string, req Request) (State, error) {
	if err := check(&req); err != nil {
		return State{}, err
	}
	if err := checkTarget(filepath.Join(dir, req.Name), req.Conflict); err != nil {
		return State{}, err
	}

	sum := sha256.Sum256(fmt.Appendf(nil, "%s\x00%s\x00%d\x00%d", dir, req.Name, req.Size, req.Modified))
	id := hex.EncodeToString(sum[:12])

	m.mu.Lock()
	s := m.open[id]
	if s == nil {
		s = &session{}
		m.open[id] = s
	}
	m.mu.Unlock()

	if !s.mu.TryLock() {
		return State{}, ErrBusy
	}
	defer s.mu.Unlock()
	if s.done { // terminé ou annulé entre la recherche et le verrou
		return State{}, ErrBusy
	}
	s.req, s.dir = req, dir
	s.partial = filepath.Join(dir, vfs.PartialPrefix+id)
	sweep(dir) // avant prepare, qui recrée le fichier partiel si besoin
	if err := s.prepare(); err != nil {
		m.forget(id, s)
		return State{}, err
	}
	return State{ID: id, Offset: s.offset, Chunk: ChunkSize}, nil
}

func (s *session) prepare() error {
	f, err := s.openPartial(os.O_CREATE)
	if err != nil {
		return err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return ErrTarget
	}
	s.offset = info.Size()
	if s.offset > s.req.Size {
		if err := f.Truncate(0); err != nil {
			return err
		}
		s.offset = 0
	}
	if free, _, err := files.Space(s.dir); err == nil {
		if need := uint64(s.req.Size - s.offset); need > 0 && need+reserve > free {
			if s.offset == 0 {
				os.Remove(s.partial)
			}
			return ErrSpace
		}
	}
	return nil
}

func (s *session) openPartial(extra int) (*os.File, error) {
	return os.OpenFile(s.partial, os.O_WRONLY|syscall.O_NOFOLLOW|extra, 0o600)
}

func (m *Manager) lock(id string) (*session, error) {
	m.mu.Lock()
	s := m.open[id]
	m.mu.Unlock()
	if s == nil {
		return nil, ErrUnknown
	}
	if !s.mu.TryLock() {
		return nil, ErrBusy
	}
	if s.done {
		s.mu.Unlock()
		return nil, ErrUnknown
	}
	return s, nil
}

func (m *Manager) forget(id string, s *session) {
	s.done = true
	m.mu.Lock()
	if m.open[id] == s {
		delete(m.open, id)
	}
	m.mu.Unlock()
}

// Write ajoute un morceau complet, après contrôle de sa somme CRC-32.
// Elle renvoie la position attendue, y compris avec ErrOffset.
func (m *Manager) Write(id string, offset int64, crc uint32, data []byte) (int64, error) {
	s, err := m.lock(id)
	if err != nil {
		return 0, err
	}
	defer s.mu.Unlock()
	if offset != s.offset {
		return s.offset, ErrOffset
	}
	if int64(len(data)) > s.req.Size-s.offset {
		return s.offset, ErrSize
	}
	if crc32.ChecksumIEEE(data) != crc {
		return s.offset, ErrChecksum
	}
	f, err := s.openPartial(0)
	if err != nil {
		return s.offset, err
	}
	_, err = f.WriteAt(data, offset)
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		// Retirer un éventuel morceau incomplet pour que la reprise reste juste.
		_ = os.Truncate(s.partial, s.offset)
		return s.offset, err
	}
	s.offset += int64(len(data))
	return s.offset, nil
}

// Finish vérifie la taille puis met le fichier en place. Renvoie son chemin et sa taille.
func (m *Manager) Finish(id string) (string, int64, error) {
	s, err := m.lock(id)
	if err != nil {
		return "", 0, err
	}
	defer s.mu.Unlock()
	f, err := s.openPartial(0)
	if err != nil {
		return "", 0, err
	}
	info, err := f.Stat()
	if err == nil && (info.Size() != s.req.Size || s.offset != s.req.Size) {
		err = ErrSize
	}
	if err == nil {
		err = f.Sync()
	}
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return "", 0, err
	}

	target := filepath.Join(s.dir, s.req.Name)
	mode := fs.FileMode(0o644)
	if old, err := os.Lstat(target); err == nil && old.Mode().IsRegular() && s.req.Conflict == Replace {
		mode = old.Mode().Perm()
	}
	var modified time.Time
	if s.req.Modified > 0 {
		modified = time.UnixMilli(s.req.Modified)
	}
	files.Finalize(s.partial, mode, modified)

	final, err := place(s.partial, target, s.req.Conflict)
	if err != nil {
		return "", 0, err
	}
	m.forget(id, s)
	return final, s.req.Size, nil
}

func (m *Manager) Cancel(id string) error {
	s, err := m.lock(id)
	if err != nil {
		return err
	}
	defer s.mu.Unlock()
	m.forget(id, s)
	if err := os.Remove(s.partial); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return nil
}

func checkTarget(target string, c Conflict) error {
	info, err := os.Lstat(target)
	switch {
	case errors.Is(err, fs.ErrNotExist):
		return nil
	case err != nil:
		return err
	case c == Fail:
		return ErrExists
	case c == Replace && !info.Mode().IsRegular():
		return ErrTarget
	}
	return nil
}

func place(partial, target string, c Conflict) (string, error) {
	if c == Replace {
		if err := checkTarget(target, c); err != nil {
			return "", err
		}
		return target, os.Rename(partial, target)
	}
	for i := 0; i < 1000; i++ {
		candidate := target
		if i > 0 {
			candidate = filepath.Join(filepath.Dir(target), vfs.Numbered(filepath.Base(target), i, false))
		}
		err := files.MoveNew(partial, candidate)
		if err == nil {
			return candidate, nil
		}
		if !errors.Is(err, fs.ErrExist) {
			return "", err
		}
		if c == Fail {
			return "", ErrExists
		}
	}
	return "", ErrExists
}

// sweep retire les envois abandonnés depuis longtemps dans ce dossier.
func sweep(dir string) {
	old, _ := filepath.Glob(filepath.Join(escapeGlob(dir), vfs.PartialPrefix+"*"))
	for _, p := range old {
		if info, err := os.Lstat(p); err == nil && info.Mode().IsRegular() && time.Since(info.ModTime()) > staleAge {
			os.Remove(p)
		}
	}
}

func escapeGlob(s string) string {
	return strings.NewReplacer(`\`, `\\`, `*`, `\*`, `?`, `\?`, `[`, `\[`).Replace(s)
}
