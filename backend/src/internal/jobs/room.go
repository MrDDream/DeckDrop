package jobs

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"path"

	"deckdrop/internal/vfs"
)

// volume est une destination dont on connaît l'espace libre : le disque du Deck.
type volume interface {
	Room(dir string) (uint64, error)
	Same(a, b string) bool
}

// room refuse une copie trop grosse avant d'écrire quoi que ce soit. Les dossiers lus ici
// sont gardés pour la copie, qui ne les demande donc pas une seconde fois.
func (j *job) room(ctx context.Context, src, dst vfs.FS) error {
	j.listed = map[string][]vfs.Entry{}
	disk, ok := dst.(volume)
	if !ok {
		return nil
	}
	var need int64
	var walk func(e vfs.Entry, to string, fresh bool) error
	walk = func(e vfs.Entry, to string, fresh bool) error {
		if err := j.gate(ctx); err != nil {
			return err
		}
		if e.Link {
			return nil
		}
		old, err := vfs.Entry{}, error(fs.ErrNotExist)
		if !fresh {
			old, err = dst.Stat(ctx, to)
		}
		if e.Dir {
			children, listErr := j.list(ctx, src, e.Path)
			if listErr != nil {
				return ctx.Err() // signalé pendant la copie
			}
			j.listed[e.Path] = children
			for _, c := range children {
				if !j.wants(j.Paths[0], c) {
					continue
				}
				if err := walk(c, path.Join(to, c.Name), errors.Is(err, fs.ErrNotExist)); err != nil {
					return err
				}
			}
			return nil
		}
		mine, _ := j.log.known(to)
		switch {
		case err != nil:
			need += max(0, e.Size-j.log.position(to)) // le début est peut-être déjà écrit
		case !mine && j.Conflict == "replace":
			need += max(0, e.Size-old.Size)
		}
		return nil
	}
	for _, p := range j.Paths {
		done := j.log.item(p)
		if done.over {
			continue
		}
		if j.Kind == "sync" {
			if err := walk(vfs.Entry{Path: p, Dir: true}, j.Dir, false); err != nil {
				return err
			}
			continue
		}
		root, err := j.stat(ctx, src, p)
		if err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			continue
		}
		target, fresh := done.target, false
		if target == "" {
			target = path.Join(j.Dir, root.Name)
			_, err := dst.Stat(ctx, target)
			fresh = errors.Is(err, fs.ErrNotExist) || j.Conflict == "rename"
		}
		if fresh && j.Kind == "move" && j.Src == j.Dst && disk.Same(p, j.Dir) {
			continue // simple changement de place
		}
		if err := walk(root, target, fresh); err != nil {
			return err
		}
	}
	if free, err := disk.Room(j.Dir); err == nil && need > 0 && uint64(need) > free {
		return fmt.Errorf("espace libre insuffisant, il manque %d octets", uint64(need)-free)
	}
	return nil
}

// list lit un dossier, ou rend ce que room en a déjà lu.
func (j *job) list(ctx context.Context, src vfs.FS, dir string) (children []vfs.Entry, err error) {
	if known, ok := j.listed[dir]; ok {
		delete(j.listed, dir)
		return known, nil
	}
	err = j.insist(ctx, func() (err error) { children, err = src.List(ctx, dir); return err })
	return children, err
}
