// Package system décrit le Deck : version de SteamOS et répartition du stockage.
package system

import (
	"bufio"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"

	"deckdrop/internal/files"
	"deckdrop/internal/games"
)

const freshness = 10 * time.Minute

type Part struct {
	ID   string `json:"id"` // games, gamedata, files, roms, trash, other
	Size int64  `json:"size"`
}

type Volume struct {
	Internal bool   `json:"internal"`
	Name     string `json:"name,omitempty"`
	Path     string `json:"path"`
	Total    int64  `json:"total"`
	Free     int64  `json:"free"`
	Parts    []Part `json:"parts"`
}

type Info struct {
	OS        string   `json:"os"`
	Build     string   `json:"build,omitempty"`
	Model     string   `json:"model,omitempty"`
	Volumes   []Volume `json:"volumes"`
	Computing bool     `json:"computing"`
}

type System struct {
	files   *files.Files
	library *games.Library

	mu      sync.Mutex
	parts   map[string][]Part
	done    time.Time
	running bool
}

func New(f *files.Files, l *games.Library) *System {
	return &System{files: f, library: l, parts: map[string][]Part{}}
}

// Invalidate demande un nouveau calcul, après un transfert par exemple.
func (s *System) Invalidate() {
	s.mu.Lock()
	s.done = time.Time{}
	s.mu.Unlock()
}

// simulate n'existe que dans la version de démonstration (voir demo.go).
var simulate func(*Info)

// Info répond tout de suite ; la répartition se calcule en arrière-plan.
func (s *System) Info() Info {
	out := Info{Volumes: []Volume{}}
	out.OS, out.Build = osRelease("/etc/os-release")
	out.Model = model()
	s.mu.Lock()
	if !s.running && time.Since(s.done) > freshness {
		s.running = true
		go s.compute()
	}
	parts := s.parts
	out.Computing = s.running
	s.mu.Unlock()

	for _, v := range s.volumes() {
		free, total, err := files.Space(v.Path)
		if err != nil || total == 0 {
			continue
		}
		v.Free, v.Total = int64(free), int64(total)
		v.Parts = []Part{}
		rest := v.Total - v.Free
		for _, p := range parts[v.Path] {
			p.Size = min(p.Size, rest) // tailles annoncées par Steam parfois optimistes
			rest -= p.Size
			v.Parts = append(v.Parts, p)
		}
		v.Parts = append(v.Parts, Part{"other", rest})
		out.Volumes = append(out.Volumes, v)
	}
	if simulate != nil {
		simulate(&out)
	}
	return out
}

func (s *System) volumes() []Volume {
	out := []Volume{{Internal: true, Path: s.files.Home}}
	seen := map[uint64]bool{device(s.files.Home): true}
	for _, p := range s.files.Volumes() {
		if d := device(p); d != 0 && !seen[d] {
			seen[d] = true
			out = append(out, Volume{Name: filepath.Base(p), Path: p})
		}
	}
	return out
}

func device(path string) uint64 {
	var st syscall.Stat_t
	if syscall.Stat(path, &st) != nil {
		return 0
	}
	return uint64(st.Dev)
}

func (s *System) compute() {
	parts := map[string][]Part{}
	installed := s.library.List()
	for _, v := range s.volumes() {
		dev := device(v.Path)
		sum := func(paths ...string) (total int64) {
			for _, p := range paths {
				total += usage(p, dev)
			}
			return total
		}
		var gameSize, dataSize int64
		for _, g := range installed {
			if len(g.Folders) > 0 && g.Steam && g.Folders[0].ID == "install" && device(g.Folders[0].Path) == dev {
				gameSize += g.Size
			}
		}
		steam := map[string]bool{}
		for _, lib := range s.library.Libraries() {
			if device(lib) == dev {
				steam[lib] = true
				dataSize += sum(filepath.Join(lib, "compatdata"), filepath.Join(lib, "shadercache"), filepath.Join(lib, "workshop"))
			}
		}
		var personal int64
		entries, _ := os.ReadDir(v.Path)
		for _, e := range entries {
			full := filepath.Join(v.Path, e.Name())
			if strings.HasPrefix(e.Name(), ".") || steam[full] || steam[filepath.Join(full, "steamapps")] || e.Name() == "Emulation" || e.Name() == "homebrew" || e.Name() == "lost+found" {
				continue
			}
			personal += sum(full)
		}
		trash := filepath.Join(v.Path, ".Trash-"+itoa(os.Getuid()))
		if v.Internal {
			trash = filepath.Join(v.Path, ".local/share/Trash")
		}
		parts[v.Path] = []Part{
			{"games", gameSize}, {"gamedata", dataSize}, {"roms", sum(filepath.Join(v.Path, "Emulation"))},
			{"files", personal}, {"trash", sum(trash)},
		}
	}
	s.mu.Lock()
	s.parts, s.done, s.running = parts, time.Now(), false
	s.mu.Unlock()
}

// usage additionne l'espace réellement occupé, sans changer de volume.
func usage(root string, dev uint64) (total int64) {
	_ = filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return nil
		}
		st, ok := info.Sys().(*syscall.Stat_t)
		if !ok {
			return nil
		}
		if uint64(st.Dev) != dev {
			if d.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		total += st.Blocks * 512
		return nil
	})
	return total
}

func itoa(i int) string {
	if i < 10 {
		return string(rune('0' + i))
	}
	return itoa(i/10) + itoa(i%10)
}

func osRelease(path string) (name, build string) {
	f, err := os.Open(path)
	if err != nil {
		return "Linux", ""
	}
	defer f.Close()
	v := map[string]string{}
	for s := bufio.NewScanner(f); s.Scan(); {
		if key, value, ok := strings.Cut(s.Text(), "="); ok {
			v[key] = strings.Trim(value, `"'`)
		}
	}
	name = strings.TrimSpace(v["NAME"] + " " + v["VERSION_ID"])
	if name == "" {
		name = "Linux"
	}
	return name, v["BUILD_ID"]
}

func model() string {
	raw, _ := os.ReadFile("/sys/devices/virtual/dmi/id/product_name")
	switch strings.TrimSpace(string(raw)) {
	case "Jupiter":
		return "Steam Deck LCD"
	case "Galileo":
		return "Steam Deck OLED"
	}
	return ""
}
