package saves

import (
	"context"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode"

	"deckdrop/internal/files"
	"deckdrop/internal/games"
	"deckdrop/internal/vfs"
)

// Folder est un dossier qui contient des sauvegardes, ou qui y ressemble.
type Folder struct {
	Path     string    `json:"path"`
	Kind     string    `json:"kind"` // cloud, prefix, install, home ou other
	Size     int64     `json:"size"`
	Files    int       `json:"files"`
	Modified time.Time `json:"modified,omitzero"`
	Chosen   bool      `json:"chosen"`
}

// places note un dossier par rapport au jeu : « prefix/pfx/… ». Il se retrouve ainsi après un
// déménagement du jeu vers une carte SD, ou sur un autre Deck.
type places struct {
	home  string
	roots []root
}

type root struct{ id, path string }

func newPlaces(f *files.Files, g games.Game) places {
	p := places{home: f.Home}
	for _, x := range g.Folders {
		switch x.ID {
		case "prefix", "install":
			p.roots = append(p.roots, root{x.ID, x.Path})
		case "saves": // un dossier par compte Steam
			p.roots = append(p.roots, root{"cloud-" + filepath.Base(filepath.Dir(x.Path)), x.Path})
		}
	}
	return p
}

func (p places) encode(dir string) string {
	for _, r := range append(slices.Clone(p.roots), root{"home", p.home}) {
		if dir != r.path && vfs.Within(dir, r.path) {
			return r.id + dir[len(r.path):]
		}
	}
	return dir // absolu
}

func (p places) kind(dir string) string {
	id, _, _ := strings.Cut(p.encode(dir), "/")
	switch {
	case id == "":
		return "other"
	case strings.HasPrefix(id, "cloud-"):
		return "cloud"
	}
	return id
}

func (p places) decode(code string) (string, error) {
	id, rest, _ := strings.Cut(code, "/")
	if rest == "" || slices.Contains(strings.Split(rest, "/"), "..") {
		return "", ErrArchive
	}
	if id == "" {
		return vfs.Clean(code)
	}
	var clouds []string
	for _, r := range append(slices.Clone(p.roots), root{"home", p.home}) {
		if r.id == id {
			return filepath.Join(r.path, rest), nil
		}
		if strings.HasPrefix(r.id, "cloud-") {
			clouds = append(clouds, r.path)
		}
	}
	if strings.HasPrefix(id, "cloud-") && len(clouds) == 1 { // autre compte, autre Deck
		return filepath.Join(clouds[0], rest), nil
	}
	return "", ErrMissing
}

var (
	savesName = regexp.MustCompile(`(?i)^(save|saves|saved|saved ?games?|save ?games?|savedata|save_data|profiles?|slots?)$`)
	// Dossiers de Windows, de pilotes ou de moteurs, présents pour tous les jeux.
	noise = regexp.MustCompile(`(?i)^(microsoft|windows|temp|cache|.*cache|cef|crash.*|nvidia.*|amd|intel|unrealengine|unity|packages|my (music|pictures|videos)|downloads|templates|programs|epic ?games.*|.*launcher.*|goldberg.*)$`)
)

// candidates cherche les endroits où les jeux rangent d'habitude leurs sauvegardes.
func (s *Store) candidates(ctx context.Context, g games.Game) []Folder {
	p := newPlaces(s.files, g)
	out := []Folder{}
	add := func(dir string, likely bool) {
		if slices.ContainsFunc(out, func(f Folder) bool { return f.Path == dir }) {
			return
		}
		if real, err := s.allowed(g, dir); err != nil || real != dir {
			return
		}
		if f := s.describe(ctx, p, dir); f.Files > 0 {
			f.Chosen = likely
			out = append(out, f)
		}
	}
	for _, r := range p.roots {
		switch {
		case strings.HasPrefix(r.id, "cloud-"):
			add(filepath.Join(r.path, "remote"), true)
		case r.id == "prefix":
			user := filepath.Join(r.path, "pfx/drive_c/users/steamuser")
			for _, d := range children(filepath.Join(user, "Saved Games")) {
				add(d, true)
			}
			for _, d := range children(filepath.Join(user, "Documents")) {
				if strings.EqualFold(filepath.Base(d), "My Games") {
					for _, d := range children(d) {
						add(d, true)
					}
				} else {
					add(d, true)
				}
			}
			for _, company := range children(filepath.Join(user, "AppData/LocalLow")) {
				for _, d := range children(company) {
					add(d, true)
				}
			}
			for _, where := range []string{"AppData/Local", "AppData/Roaming"} {
				for _, d := range children(filepath.Join(user, where)) {
					if saved := filepath.Join(d, "Saved/SaveGames"); len(entries(saved)) > 0 { // Unreal Engine
						add(saved, true)
						continue
					}
					add(d, slices.ContainsFunc(children(d), func(c string) bool { return savesName.MatchString(filepath.Base(c)) }))
				}
			}
		case r.id == "install":
			for _, d := range children(r.path) {
				if savesName.MatchString(filepath.Base(d)) {
					add(d, true)
					continue
				}
				for _, d := range children(d) {
					if savesName.MatchString(filepath.Base(d)) {
						add(d, true)
					}
				}
			}
		}
	}
	// Jeux Linux : un dossier au nom du jeu.
	wanted := letters(g.Name)
	for _, where := range []string{".config/unity3d", ".local/share", ".config"} {
		for _, d := range children(filepath.Join(p.home, where)) {
			if where == ".config/unity3d" {
				for _, d := range children(d) {
					if wanted != "" && letters(filepath.Base(d)) == wanted {
						add(d, true)
					}
				}
			} else if wanted != "" && letters(filepath.Base(d)) == wanted {
				add(d, true)
			}
		}
	}
	// Le dossier suivi par Steam Cloud est le plus sûr : il passe devant.
	slices.SortStableFunc(out, func(a, b Folder) int { return rank(a) - rank(b) })
	return out
}

func rank(f Folder) int {
	switch {
	case f.Kind == "cloud":
		return 0
	case f.Chosen:
		return 1
	}
	return 2
}

// letters ne garde que lettres et chiffres : « Stardew Valley » et « StardewValley ».
func letters(name string) string {
	return strings.Map(func(c rune) rune {
		if unicode.IsLetter(c) || unicode.IsDigit(c) {
			return unicode.ToLower(c)
		}
		return -1
	}, name)
}

func entries(dir string) []fs.DirEntry {
	list, _ := os.ReadDir(dir)
	return list
}

// children liste les vrais sous-dossiers, sans ceux que tous les jeux ont.
func children(dir string) []string {
	var out []string
	for _, e := range entries(dir) {
		if e.IsDir() && !noise.MatchString(e.Name()) {
			out = append(out, filepath.Join(dir, e.Name()))
		}
	}
	return out
}

// Au-delà, le dossier n'a rien d'une sauvegarde : inutile de tout compter.
const maxFiles = 20_000

func (s *Store) describe(ctx context.Context, p places, dir string) Folder {
	f := Folder{Path: dir, Kind: p.kind(dir)}
	_ = filepath.WalkDir(dir, func(_ string, d fs.DirEntry, err error) error {
		if ctx.Err() != nil || f.Files >= maxFiles {
			return filepath.SkipAll
		}
		if err != nil || !d.Type().IsRegular() {
			return nil
		}
		if info, err := d.Info(); err == nil {
			f.Files++
			f.Size += info.Size()
			if info.ModTime().After(f.Modified) {
				f.Modified = info.ModTime()
			}
		}
		return nil
	})
	return f
}
