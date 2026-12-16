// Package vfs définit ce que le Deck et les serveurs distants ont en commun.
package vfs

import (
	"context"
	"errors"
	"io"
	"path"
	"sort"
	"strings"
	"time"
)

// Deck désigne le disque du Steam Deck ; les autres sources sont des connexions.
const Deck = "deck"

// PartialPrefix marque les fichiers en cours d'écriture, jamais affichés.
const PartialPrefix = ".deckdrop-partiel-"

var (
	ErrPath        = errors.New("chemin invalide")
	ErrName        = errors.New("nom de fichier invalide")
	ErrReserved    = errors.New("ce dossier est réservé à DeckDrop")
	ErrProtected   = errors.New("ce dossier est protégé")
	ErrNotDir      = errors.New("ce n'est pas un dossier")
	ErrUnsupported = errors.New("ce serveur ne permet pas cette opération")
	// ErrLost distingue une coupure, qui mérite d'insister, d'un vrai refus.
	ErrLost = errors.New("connexion perdue")
)

// Named donne au fichier partiel un nom stable : il peut être retrouvé après un arrêt.
type Named interface{ Partial() string }

// Resumable est une source que l'on peut replacer pour reprendre une écriture coupée.
type Resumable interface {
	io.Reader
	Named
	// Start est la position déjà garantie sur le disque avant un arrêt, 0 sinon.
	Start() int64
	// Saved note que tout ce qui précède offset est écrit pour de bon.
	Saved(offset int64)
	// Rewind repart de offset : tout ce qui précède est arrivé à destination.
	Rewind(offset int64)
	// Retry attend avant un nouvel essai, ou renvoie une erreur s'il faut renoncer.
	Retry(err error) error
}

type Entry struct {
	Name     string    `json:"name"`
	Path     string    `json:"path"`
	Dir      bool      `json:"dir"`
	Link     bool      `json:"link,omitempty"`
	Broken   bool      `json:"broken,omitempty"`
	Size     int64     `json:"size"`
	Modified time.Time `json:"modified"`
	Mode     string    `json:"mode,omitempty"`
}

// FS est un emplacement de fichiers. Les chemins sont absolus, séparés par « / ».
type FS interface {
	List(ctx context.Context, dir string) ([]Entry, error)
	// Stat renvoie fs.ErrNotExist si rien ne porte ce nom.
	Stat(ctx context.Context, p string) (Entry, error)
	Open(ctx context.Context, p string, offset int64) (io.ReadCloser, error)
	// Create n'écrase un fichier que si replace est vrai. Le fichier final
	// n'apparaît qu'une fois complet.
	Create(ctx context.Context, p string, r io.Reader, size int64, modified time.Time, replace bool) error
	Mkdir(ctx context.Context, p string) error
	// Rename n'écrase jamais.
	Rename(ctx context.Context, from, to string) error
	DeleteFile(ctx context.Context, p string) error
	Rmdir(ctx context.Context, p string) error
}

// Linker est proposé par les emplacements qui gèrent les liens symboliques.
type Linker interface {
	Readlink(p string) (string, error)
	Symlink(target, p string) error
}

// CheckName valide un nom simple, sans séparateur de dossier.
func CheckName(name string) error {
	if name == "" || name == "." || name == ".." || len(name) > 255 ||
		strings.ContainsAny(name, "/\x00") || strings.HasPrefix(name, PartialPrefix) {
		return ErrName
	}
	return nil
}

// Clean valide un chemin absolu.
func Clean(p string) (string, error) {
	if !path.IsAbs(p) || strings.ContainsRune(p, 0) {
		return "", ErrPath
	}
	return path.Clean(p), nil
}

// Within indique si p est parent lui-même ou se trouve dedans.
func Within(p, parent string) bool {
	return p == parent || strings.HasPrefix(p, strings.TrimSuffix(parent, "/")+"/")
}

// Sort range les dossiers d'abord, puis par nom.
func Sort(entries []Entry) {
	sort.Slice(entries, func(i, j int) bool {
		a, b := entries[i], entries[j]
		if a.Dir != b.Dir {
			return a.Dir
		}
		if x, y := strings.ToLower(a.Name), strings.ToLower(b.Name); x != y {
			return x < y
		}
		return a.Name < b.Name
	})
}

// Numbered insère « (i) » avant l'extension.
func Numbered(name string, i int, dir bool) string {
	ext := path.Ext(name)
	if dir || ext == name { // dossier, ou fichier caché comme .bashrc
		ext = ""
	}
	return strings.TrimSuffix(name, ext) + " (" + itoa(i) + ")" + ext
}

func itoa(i int) string {
	if i < 10 {
		return string(rune('0' + i))
	}
	return itoa(i/10) + itoa(i%10)
}
