package files

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"

	"deckdrop/internal/vfs"
)

// ErrNoRights : exFAT, FAT et NTFS ne gardent pas les droits de chaque fichier.
var ErrNoRights = errors.New("ce volume ne gère pas les droits des fichiers")

const special = fs.ModeSetuid | fs.ModeSetgid | fs.ModeSticky

// ModeChange ajoute les droits de On et retire ceux de Off ; les autres ne changent pas,
// ce qui permet d'agir sur plusieurs éléments aux droits différents.
type ModeChange struct {
	On, Off fs.FileMode
	// Deep applique aussi le changement au contenu des dossiers.
	Deep bool
}

func (c ModeChange) apply(mode fs.FileMode) fs.FileMode {
	return (mode&^c.Off | c.On) & (fs.ModePerm | special)
}

// inside est le changement pour le contenu d'un dossier. Le droit d'exécution n'a pas le
// même sens pour un dossier (y entrer) et pour un fichier : on ne l'ajoute qu'aux dossiers
// et aux fichiers déjà exécutables, et on ne le retire qu'aux fichiers.
func (c ModeChange) inside(info fs.FileInfo) ModeChange {
	const run = 0o111
	if info.IsDir() {
		c.Off &^= run
	} else if info.Mode()&run == 0 {
		c.On &^= run
	}
	return c
}

// Chmod change les droits. Tous les éléments sont vérifiés avant le premier changement.
// failed compte les éléments contenus qui ont refusé.
func (f *Files) Chmod(ctx context.Context, paths []string, c ModeChange) (failed int, err error) {
	targets := make([]string, len(paths))
	for i, p := range paths {
		full, err := f.Movable(p)
		if err != nil {
			return 0, err
		}
		info, err := os.Lstat(full)
		if err != nil {
			return 0, err
		}
		if !info.IsDir() && !info.Mode().IsRegular() {
			return 0, vfs.ErrUnsupported
		}
		if slices.Contains([]string{"exFAT", "FAT", "NTFS"}, Kind(full)) {
			return 0, ErrNoRights
		}
		targets[i] = full
	}
	for _, p := range targets {
		n, err := f.chmod(ctx, p, c, false)
		failed += n
		if err != nil {
			return failed, err
		}
	}
	return failed, nil
}

// chmod traite path, puis son contenu si c.Deep. nested : path est lui-même un contenu.
func (f *Files) chmod(ctx context.Context, path string, c ModeChange, nested bool) (failed int, err error) {
	if err := ctx.Err(); err != nil {
		return 0, err
	}
	info, err := os.Lstat(path)
	if err != nil {
		return 0, err
	}
	own := c // le contenu reçoit toujours le changement d'origine
	if nested {
		own = c.inside(info)
	}
	old := info.Mode() & (fs.ModePerm | special)
	if !info.IsDir() || !c.Deep {
		return 0, set(path, old, own.apply(old))
	}
	own.Off &^= 0o111 // sans ce droit, plus moyen d'entrer dans le dossier pour traiter le reste
	// Les droits ajoutés servent à lire le dossier, ceux qu'on retire partent en dernier.
	if err := set(path, old, old|own.On); err != nil {
		return 0, err
	}
	items, err := os.ReadDir(path)
	if err != nil {
		failed++
	}
	for _, i := range items {
		full := filepath.Join(path, i.Name())
		// Un lien ne doit jamais faire sortir du dossier.
		if f.Private(full) || !i.IsDir() && !i.Type().IsRegular() {
			continue
		}
		n, err := f.chmod(ctx, full, c, true)
		failed += n
		if ctx.Err() != nil {
			return failed, ctx.Err()
		}
		if err != nil {
			failed++
		}
	}
	return failed, set(path, old|own.On, own.apply(old))
}

func set(path string, old, mode fs.FileMode) error {
	if mode == old {
		return nil
	}
	return os.Chmod(path, mode)
}
