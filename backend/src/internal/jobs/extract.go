package jobs

import (
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"path"
	"strings"

	"deckdrop/internal/vfs"
)

var (
	errEncrypted = errors.New("archive protégée par un mot de passe")
	errPassword  = errors.New("mot de passe incorrect")
	errArchive   = errors.New("archive illisible ou endommagée")
	errEmpty     = errors.New("archive vide")
	errOutside   = errors.New("chemin refusé, il sort du dossier d'extraction")
	errRoom      = errors.New("espace insuffisant pour tout extraire")
)

// inside range un nom d'archive dans le dossier d'extraction, quoi qu'il contienne.
func inside(name string) ([]string, error) {
	var parts []string
	for _, p := range strings.Split(name, "/") {
		switch p {
		case "", ".":
		case "..":
			return nil, errOutside
		default:
			if err := vfs.CheckName(p); err != nil {
				return nil, err
			}
			parts = append(parts, p)
		}
	}
	return parts, nil
}

// extract décompresse une archive dans un nouveau dossier qui porte son nom. Rien
// d'existant n'est jamais modifié.
func (j *job) extract(ctx context.Context, src, dst vfs.FS, p string) (clean bool, err error) {
	disk, ok := src.(interface{ Resolve(string) (string, error) })
	match := archiveName.FindStringSubmatch(path.Base(p))
	if !ok || match == nil {
		return false, vfs.ErrUnsupported
	}
	real, err := disk.Resolve(p)
	if err != nil {
		return false, err
	}

	// Inventaire d'abord : rien n'est écrit si l'archive est illisible ou trop grosse.
	var total, files int64
	tops, loose := map[string]bool{}, false
	password, sure := string(j.Password), false
	err = walkArchive(real, match[2], password, func(m member) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		parts, err := inside(m.name)
		if err == nil && !j.picked(parts) {
			return nil
		}
		if m.encrypted && password == "" {
			return errEncrypted
		}
		if m.encrypted && !sure && !m.dir && m.size != 0 {
			if !m.unlocks() {
				return errPassword
			}
			sure = true
		}
		if err != nil || len(parts) == 0 {
			return nil // signalé pendant l'extraction
		}
		tops[parts[0]] = true
		loose = loose || (len(parts) == 1 && !m.dir)
		if !m.dir {
			files++
			total += max(0, m.size)
		}
		return nil
	})
	if err != nil {
		return false, err
	}
	if len(tops) == 0 {
		return false, errEmpty
	}
	if d, ok := dst.(interface {
		Room(dir string) (uint64, error)
	}); ok {
		if room, err := d.Room(j.Dir); err == nil && uint64(total) > room {
			return false, errRoom
		}
	}
	j.files.Add(files)
	j.bytes.Add(total)

	// « jeu.zip » qui ne contient que « jeu/ » ne doit pas donner « jeu/jeu/ ».
	strip := 0
	if len(tops) == 1 && !loose && tops[match[1]] {
		strip = 1
	}
	if len(j.Only) > 0 {
		strip = len(split(j.Base))
	}
	target := j.log.item(p).target // dossier d'un essai précédent
	chosen := target != ""
	if !chosen {
		target = path.Join(j.Dir, match[1])
		if _, err := dst.Stat(ctx, target); err == nil {
			if target, err = free(ctx, dst, target, true); err != nil {
				return false, err
			}
		} else if !errors.Is(err, fs.ErrNotExist) {
			return false, err
		}
	}
	if err := dst.Mkdir(ctx, target); err != nil && !(chosen && errors.Is(err, fs.ErrExist)) {
		return false, err
	}
	j.log.add(line{Item: p, Target: target})
	before := j.troubles.Load()
	made := map[string]bool{target: true}
	var mkdir func(dir string) error
	mkdir = func(dir string) error {
		if made[dir] {
			return nil
		}
		if err := mkdir(path.Dir(dir)); err != nil {
			return err
		}
		if err := dst.Mkdir(ctx, dir); err != nil && !errors.Is(err, fs.ErrExist) {
			return err
		}
		made[dir] = true
		return nil
	}

	err = walkArchive(real, match[2], password, func(m member) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		parts, err := inside(m.name)
		if err != nil {
			if len(j.Only) == 0 {
				j.failed(m.name, err)
			}
			return nil
		}
		if len(parts) <= strip || !j.picked(parts) {
			return nil
		}
		to := path.Join(append([]string{target}, parts[strip:]...)...)
		if m.dir {
			if err := mkdir(to); err != nil {
				j.failed(m.name, err)
			}
			return nil
		}
		if m.special {
			j.skipped.Add(1)
			return nil
		}
		j.set(func() { j.Current = path.Base(to) })
		if err := j.unpack(ctx, dst, mkdir, m, to); err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			j.failed(m.name, err)
			return nil
		}
		j.filesDone.Add(1)
		return nil
	})
	return err == nil && j.troubles.Load() == before, err
}

func (j *job) unpack(ctx context.Context, dst vfs.FS, mkdir func(string) error, m member, to string) error {
	if err := mkdir(path.Dir(to)); err != nil {
		return err
	}
	verdict, err := j.judge(ctx, dst, to, m.size, m.modified, false)
	if err != nil {
		return err
	}
	switch verdict {
	case landed:
		j.moved.Add(max(0, m.size))
		j.landed(dst, to)
		return nil
	case taken:
		return fs.ErrExist
	}
	in, err := m.open()
	if err != nil {
		return broken(err)
	}
	defer in.Close()
	count := &counter{ctx: ctx, j: j, r: in, name: j.partialName(to, m.size, m.modified)}
	var r io.Reader = count
	if m.size >= 0 {
		r = limited{io.LimitReader(count, m.size+1), count} // une archive piégée peut mentir sur la taille
	}
	j.log.add(line{Begin: to, Partial: count.name})
	if err := dst.Create(ctx, to, r, m.size, m.modified, verdict == overwrite); err != nil {
		j.moved.Add(-count.sent)
		for _, known := range []error{fs.ErrExist, fs.ErrPermission, fs.ErrNotExist, vfs.ErrName, vfs.ErrReserved} {
			if errors.Is(err, known) {
				return err
			}
		}
		var disk *fs.PathError
		if errors.As(err, &disk) {
			return err
		}
		return fmt.Errorf("%w (%v)", errArchive, err)
	}
	if d, ok := dst.(interface{ MakeExecutable(string) }); ok && m.exec {
		d.MakeExecutable(to)
	}
	j.landed(dst, to)
	return nil
}

// limited garde le nom du fichier partiel malgré la limite de taille.
type limited struct {
	io.Reader
	vfs.Named
}
