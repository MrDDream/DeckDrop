// Package games retrouve les jeux installés, leurs jaquettes et leurs dossiers.
package games

import (
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"deckdrop/internal/files"
	"deckdrop/internal/vfs"
)

type Folder struct {
	ID   string `json:"id"` // install, data, saves, shaders, workshop, screenshots
	Path string `json:"path"`
}

type Game struct {
	ID      string    `json:"id"`
	Name    string    `json:"name"`
	Steam   bool      `json:"steam"`
	Size    int64     `json:"size"`
	Played  time.Time `json:"played"`
	Cover   bool      `json:"cover"`
	Wide    bool      `json:"wide"`          // jaquette horizontale, faute de mieux
	Icon    bool      `json:"icon"`          // petite image carrée
	Art     int64     `json:"art,omitempty"` // change avec la jaquette : le navigateur garde l'ancienne sinon
	Card    bool      `json:"card"`          // sur une carte SD ou un disque externe
	Folders []Folder  `json:"folders"`
	// La taille d'un jeu non Steam arrive après un premier calcul.
	Measuring bool `json:"measuring,omitempty"`

	cover   string
	icon    string
	program string // ce que lance un jeu non Steam
	dir     string // dossier à mesurer
}

type Library struct {
	files *files.Files

	mu     sync.Mutex
	images map[string]string // par « cover/<jeu> » ou « icon/<jeu> »

	sizes     map[string]measured
	measuring bool
}

func New(f *files.Files) *Library {
	return &Library{files: f, images: map[string]string{}, sizes: map[string]measured{}}
}

func utoa(v uint32) string { return strconv.FormatUint(uint64(v), 10) }

// Libraries renvoie les dossiers steamapps, y compris sur carte SD.
func (l *Library) Libraries() []string {
	root := l.files.SteamRoot()
	if root == "" {
		return nil
	}
	candidates := []string{root}
	if raw, err := os.ReadFile(filepath.Join(root, "steamapps/libraryfolders.vdf")); err == nil {
		if n, err := parseText(string(raw)); err == nil {
			list := n.child("libraryfolders")
			for _, k := range list.order {
				candidates = append(candidates, list.children[k].values["path"])
			}
		}
	}
	for _, v := range l.files.Volumes() {
		candidates = append(candidates, v, filepath.Join(v, "SteamLibrary"))
	}
	var out []string
	for _, c := range candidates {
		if c == "" {
			continue
		}
		if dir, err := l.files.ResolveDir(filepath.Join(c, "steamapps")); err == nil && !slices.Contains(out, dir) {
			out = append(out, dir)
		}
	}
	return out
}

// Outils que Steam installe comme des jeux.
func isTool(id, name string) bool {
	return id == "228980" || strings.HasPrefix(name, "Proton ") || strings.HasPrefix(name, "Steam Linux Runtime") || name == "Steamworks Common Redistributables"
}

// List analyse les bibliothèques. Un fichier illisible n'empêche pas les autres.
func (l *Library) List() []Game {
	root := l.files.SteamRoot()
	users, _ := filepath.Glob(filepath.Join(root, "userdata/[0-9]*"))
	if root == "" {
		users = nil
	}
	out := []Game{}
	seen := map[string]bool{}
	for _, lib := range l.Libraries() {
		manifests, _ := filepath.Glob(filepath.Join(lib, "appmanifest_*.acf"))
		for _, m := range manifests {
			raw, err := os.ReadFile(m)
			if err != nil {
				continue
			}
			n, err := parseText(string(raw))
			if err != nil {
				continue
			}
			v := n.child("appstate").values
			id, name, dir := v["appid"], v["name"], v["installdir"]
			if _, err := strconv.ParseUint(id, 10, 32); err != nil || seen[id] || name == "" || vfs.CheckName(dir) != nil || isTool(id, name) {
				continue
			}
			seen[id] = true
			g := Game{ID: "steam-" + id, Name: name, Steam: true}
			g.Size, _ = strconv.ParseInt(v["sizeondisk"], 10, 64)
			if t, _ := strconv.ParseInt(v["lastplayed"], 10, 64); t > 0 {
				g.Played = time.Unix(t, 0)
			}
			l.folder(&g, "install", filepath.Join(lib, "common", dir))
			l.prefix(&g, lib, id)
			l.folder(&g, "workshop", filepath.Join(lib, "workshop/content", id))
			for _, u := range users {
				l.folder(&g, "saves", filepath.Join(u, id))
				l.folder(&g, "screenshots", filepath.Join(u, "760/remote", id, "screenshots"))
			}
			l.setCover(&g, root, users, id)
			l.setIcon(&g, root, users, id, "")
			out = append(out, g)
		}
	}
	out = append(out, l.shortcuts(root, users, seen)...)
	l.fillSizes(out)
	slices.SortFunc(out, func(a, b Game) int {
		if c := b.Played.Compare(a.Played); c != 0 {
			return c
		}
		return strings.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name))
	})
	images, volumes := map[string]string{}, l.files.Volumes()
	for i, g := range out {
		out[i].Card = len(g.Folders) > 0 && g.Folders[0].ID == "install" && slices.ContainsFunc(volumes, func(v string) bool { return vfs.Within(g.Folders[0].Path, v) })
		images["cover/"+g.ID], images["icon/"+g.ID] = g.cover, g.icon
	}
	l.mu.Lock()
	l.images = images
	l.mu.Unlock()
	return out
}

// shortcuts lit les jeux non Steam ajoutés à la bibliothèque.
func (l *Library) shortcuts(root string, users []string, seen map[string]bool) []Game {
	var out []Game
	for _, u := range users {
		raw, err := os.ReadFile(filepath.Join(u, "config/shortcuts.vdf"))
		if err != nil {
			continue
		}
		n, err := parseBinary(raw)
		if err != nil {
			continue
		}
		list := n.child("shortcuts")
		for _, k := range list.order {
			v := list.children[k].values
			id, name := v["appid"], v["appname"]
			if id == "" || name == "" || seen[id] {
				continue
			}
			seen[id] = true
			g := Game{ID: "shortcut-" + id, Name: name}
			if t, _ := strconv.ParseInt(v["lastplaytime"], 10, 64); t > 0 {
				g.Played = time.Unix(t, 0)
			}
			exe, arguments := command(v["exe"])
			start, _ := command(v["startdir"])
			start = strings.TrimRight(start, "/")
			g.program = exe
			// Un lanceur comme /usr/bin/flatpak n'apprend rien sur le jeu.
			if !strings.HasPrefix(exe, "/usr/") && filepath.IsAbs(exe) {
				l.folder(&g, "install", l.gameRoot(filepath.Dir(exe)))
			} else if start != "" && start != l.files.Home && !strings.HasPrefix(start, "/usr/") {
				l.folder(&g, "install", start)
			}
			install := ""
			if len(g.Folders) > 0 {
				install = g.Folders[0].Path
			}
			g.dir, g.Size = l.weigh(exe, arguments+" "+v["launchoptions"], install)
			l.prefix(&g, filepath.Join(root, "steamapps"), id)
			if app, err := strconv.ParseUint(id, 10, 32); err == nil {
				l.folder(&g, "screenshots", filepath.Join(u, "760/remote", strconv.FormatUint(longID(uint32(app)), 10), "screenshots"))
			}
			l.setCover(&g, root, []string{u}, id)
			l.setIcon(&g, root, []string{u}, id, strings.Trim(v["icon"], `"`))
			out = append(out, g)
		}
	}
	return out
}

func (l *Library) prefix(g *Game, lib, id string) {
	data := filepath.Join(lib, "compatdata", id)
	l.folder(g, "data", filepath.Join(data, "pfx/drive_c/users/steamuser"))
	l.folder(g, "prefix", data)
	l.folder(g, "shaders", filepath.Join(lib, "shadercache", id))
}

// Needed liste les dossiers et les programmes dont les jeux non Steam ont besoin. Un dossier
// commun, comme Téléchargements, n'en fait pas partie : seul le programme compte alors.
func (l *Library) Needed() []string {
	var out []string
	for _, g := range l.List() {
		if g.Steam {
			continue
		}
		if real, err := filepath.EvalSymlinks(g.program); err == nil {
			out = append(out, real)
		}
		for _, f := range g.Folders {
			if f.ID == "install" && !l.common(f.Path) {
				out = append(out, f.Path)
			}
		}
	}
	return out
}

func (l *Library) folder(g *Game, id, path string) {
	if !filepath.IsAbs(path) {
		return
	}
	if real, err := l.files.ResolveDir(path); err == nil {
		g.Folders = append(g.Folders, Folder{id, real})
	}
}

func (l *Library) setCover(g *Game, root string, users []string, id string) {
	var patterns []string
	for _, u := range users { // image choisie par l'utilisateur, prioritaire
		patterns = append(patterns, filepath.Join(u, "config/grid", id+"p.*"))
	}
	cache := filepath.Join(root, "appcache/librarycache")
	// Steam a changé plusieurs fois l'emplacement de ses images.
	for _, name := range []string{"library_600x900.*", "library_capsule.*"} {
		patterns = append(patterns, filepath.Join(cache, id+"_"+name), filepath.Join(cache, id, name), filepath.Join(cache, id, "*", name))
	}
	tall := len(patterns)
	for _, name := range []string{"library_header.*", "header.*"} {
		patterns = append(patterns, filepath.Join(cache, id+"_"+name), filepath.Join(cache, id, name), filepath.Join(cache, id, "*", name))
	}
	found, i := l.firstImage(patterns)
	g.cover, g.Cover, g.Wide = found, found != "", i >= tall
	if info, err := os.Stat(found); err == nil {
		g.Art = info.ModTime().UnixMilli()
	}
}

// setIcon cherche la petite image carrée du jeu. chosen est celle d'un raccourci non Steam.
func (l *Library) setIcon(g *Game, root string, users []string, id, chosen string) {
	var patterns []string
	for _, u := range users {
		patterns = append(patterns, filepath.Join(u, "config/grid", id+"_icon.*"))
	}
	cache := filepath.Join(root, "appcache/librarycache")
	// Steam nomme l'icône d'après son empreinte ; les anciennes versions, d'après le jeu.
	patterns = append(patterns, filepath.Join(cache, id, strings.Repeat("[0-9a-f]", 40)+".*"), filepath.Join(cache, id+"_icon.*"))
	g.icon, _ = l.firstImage(patterns)
	if g.icon == "" && filepath.IsAbs(chosen) && imageType(chosen) != "" {
		if real, err := l.files.Resolve(chosen); err == nil {
			if info, err := os.Stat(real); err == nil && info.Mode().IsRegular() {
				g.icon = real
			}
		}
	}
	g.Icon = g.icon != ""
}

// firstImage renvoie la première image trouvée et le rang de son motif.
func (l *Library) firstImage(patterns []string) (string, int) {
	for i, p := range patterns {
		found, _ := filepath.Glob(p)
		for _, f := range found {
			if imageType(f) == "" {
				continue
			}
			if real, err := l.files.Resolve(f); err == nil {
				return real, i
			}
		}
	}
	return "", 0
}

func imageType(path string) string {
	return map[string]string{".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".ico": "image/x-icon"}[strings.ToLower(filepath.Ext(path))]
}

// Image renvoie le fichier et le type d'une image d'un jeu : « cover » ou « icon ».
func (l *Library) Image(which, id string) (path, kind string) {
	l.mu.Lock()
	path, known := l.images[which+"/"+id], len(l.images) > 0
	l.mu.Unlock()
	if !known {
		l.List()
		l.mu.Lock()
		path = l.images[which+"/"+id]
		l.mu.Unlock()
	}
	return path, imageType(path)
}
