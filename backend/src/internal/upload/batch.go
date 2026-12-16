package upload

import (
	"crypto/rand"
	"fmt"
	"hash/crc32"
	"os"
	"path/filepath"
	"syscall"
	"time"

	"deckdrop/internal/files"
	"deckdrop/internal/vfs"
)

// Small est un petit fichier envoyé avec d'autres dans une seule demande.
type Small struct {
	Request
	CRC string `json:"crc"`
}

type Placed struct {
	Path string
	Size int64
	Err  error
}

// Batch pose plusieurs petits fichiers dont le contenu se suit dans data. Rien n'est
// écrit si un seul d'entre eux est altéré. Les règles sont celles d'un envoi
// ordinaire : fichier partiel, écriture réelle, puis nom définitif sans écraser.
func (m *Manager) Batch(list []Small, data []byte) ([]Placed, error) {
	parts := make([][]byte, len(list))
	for i := range list {
		f := &list[i]
		if f.Size < 0 || f.Size > int64(len(data)) {
			return nil, ErrSize
		}
		parts[i], data = data[:f.Size], data[f.Size:]
		if fmt.Sprintf("%08x", crc32.ChecksumIEEE(parts[i])) != f.CRC {
			return nil, ErrChecksum
		}
	}
	if len(data) > 0 {
		return nil, ErrSize
	}

	for _, f := range list {
		if f.Dir != list[0].Dir {
			return nil, ErrRequest
		}
	}

	out := make([]Placed, len(list))
	partial := make([]string, len(list))
	target := make([]string, len(list))
	defer func() {
		for _, p := range partial {
			if p != "" {
				os.Remove(p)
			}
		}
	}()
	type folder struct{ dir, sub string }
	type ready struct {
		dir string
		err error
	}
	folders := map[folder]ready{}
	volumes := map[uint64]string{}
	for i := range list {
		f := &list[i]
		key := folder{f.Dir, f.Sub}
		to, known := folders[key]
		if !known {
			if to.dir, to.err = m.files.ResolveDir(f.Dir); to.err == nil {
				to.dir, to.err = m.subfolders(to.dir, f.Sub)
			}
			if to.err == nil {
				if free, _, err := files.Space(to.dir); err == nil && free < reserve {
					to.err = ErrSpace
				}
			}
			folders[key] = to
		}
		out[i].Err = to.err
		if out[i].Err == nil {
			out[i].Err = check(&f.Request)
		}
		if out[i].Err != nil {
			continue
		}
		target[i] = filepath.Join(to.dir, f.Name)
		if out[i].Err = checkTarget(target[i], f.Conflict); out[i].Err != nil {
			continue
		}
		p := filepath.Join(to.dir, vfs.PartialPrefix+rand.Text())
		partial[i] = p
		if out[i].Err = os.WriteFile(p, parts[i], 0o600); out[i].Err != nil {
			continue
		}
		mode := os.FileMode(0o644)
		if old, err := os.Lstat(target[i]); err == nil && old.Mode().IsRegular() && f.Conflict == Replace {
			mode = old.Mode().Perm()
		}
		var modified time.Time
		if f.Modified > 0 {
			modified = time.UnixMilli(f.Modified)
		}
		files.Finalize(p, mode, modified)
		if info, err := os.Stat(to.dir); err == nil {
			volumes[uint64(info.Sys().(*syscall.Stat_t).Dev)] = to.dir
		}
	}
	// Une seule attente du disque pour tout le lot, au lieu d'une par fichier.
	for _, dir := range volumes {
		if err := m.files.Flush(dir); err != nil {
			return nil, err
		}
	}
	for i := range list {
		if out[i].Err == nil {
			out[i].Path, out[i].Err = place(partial[i], target[i], list[i].Conflict)
			out[i].Size = list[i].Size
		}
		if out[i].Err == nil {
			partial[i] = ""
		}
	}
	return out, nil
}
