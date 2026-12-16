package games

import (
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"deckdrop/internal/vfs"
)

// Steam n'annonce la taille que de ses propres jeux : celle des autres se mesure.
const sizeFreshness = 10 * time.Minute

type measured struct {
	size int64
	at   time.Time
}

// Sous-dossiers où les moteurs de jeu rangent le programme, loin du reste du jeu.
var technical = []string{"binaries", "bin", "bin32", "bin64", "win32", "win64", "wingdk", "x64", "x86", "x86_64", "linux", "linux64", "release", "retail", "_retail_", "shipping"}

// Dossiers où l'on range plusieurs jeux ou programmes : leur taille ne dit rien d'un jeu.
var shared = []string{"Applications", "AppImages", "Desktop", "Documents", "Downloads", "Emulation", "Games", "ROMs", "bin", ".local/bin", ".local/share"}

// command sépare le programme de ses arguments : « "/a b/jeu" -x ».
func command(exe string) (program, rest string) {
	exe = strings.TrimSpace(exe)
	if strings.HasPrefix(exe, `"`) {
		program, rest, _ = strings.Cut(exe[1:], `"`)
		return program, rest
	}
	return exe, ""
}

// common indique si un dossier contient autre chose que ce jeu.
func (l *Library) common(dir string) bool {
	home := l.files.Home
	if vfs.Within(home, dir) || vfs.Within(dir, filepath.Join(home, "Emulation/tools")) {
		return true
	}
	for _, s := range shared {
		if dir == filepath.Join(home, s) {
			return true
		}
	}
	if root := l.files.SteamRoot(); root != "" && vfs.Within(root, dir) {
		return true
	}
	for _, v := range l.files.Volumes() {
		if vfs.Within(v, dir) || filepath.Dir(dir) == v && slices.Contains(shared, filepath.Base(dir)) {
			return true
		}
	}
	switch filepath.Base(dir) {
	case "drive_c", "Program Files", "Program Files (x86)", "steamapps", "common":
		return true
	}
	return false
}

// gameRoot remonte du dossier du programme à celui du jeu : Jeu/Binaries/Win64 donne Jeu.
func (l *Library) gameRoot(dir string) string {
	binaries := false
	for slices.Contains(technical, strings.ToLower(filepath.Base(dir))) {
		parent := filepath.Dir(dir)
		if l.common(parent) {
			return dir
		}
		binaries = strings.EqualFold(filepath.Base(dir), "binaries")
		dir = parent
	}
	// Unreal : Jeu/Projet/Binaries à côté de Jeu/Engine.
	if parent := filepath.Dir(dir); binaries && !l.common(parent) {
		if info, err := os.Stat(filepath.Join(parent, "Engine")); err == nil && info.IsDir() {
			return parent
		}
	}
	return dir
}

// weigh choisit ce qui représente le jeu : son dossier (à mesurer), ou un seul fichier pour
// une ROM ou une AppImage. Rien si le raccourci ne fait que lancer un autre programme.
func (l *Library) weigh(program, arguments, install string) (dir string, size int64) {
	ext := strings.ToLower(filepath.Ext(program))
	launcher := strings.HasPrefix(program, "/usr/") || ext == ".sh" || ext == ".appimage"
	if launcher {
		if size := l.rom(arguments); size > 0 {
			return "", size
		}
	}
	if ext != ".appimage" && install != "" && !l.common(install) {
		return install, 0
	}
	if ext != ".sh" && !strings.HasPrefix(program, "/usr/") {
		return "", l.fileSize(program)
	}
	return "", 0
}

// rom cherche un fichier de jeu dans les arguments d'un émulateur.
func (l *Library) rom(arguments string) int64 {
	var words []string
	for i, part := range strings.Split(strings.ReplaceAll(arguments, "'", `"`), `"`) {
		if i%2 == 1 {
			words = append(words, part)
		} else {
			words = append(words, strings.Fields(part)...)
		}
	}
	for _, w := range slices.Backward(words) {
		// Ces listes ne font que désigner les vrais fichiers.
		if ext := strings.ToLower(filepath.Ext(w)); slices.Contains([]string{"", ".so", ".sh", ".cfg", ".ini", ".cue", ".gdi", ".m3u"}, ext) {
			continue
		}
		if size := l.fileSize(w); size > 0 {
			return size
		}
	}
	return 0
}

func (l *Library) fileSize(path string) int64 {
	if !filepath.IsAbs(path) {
		return 0
	}
	real, err := l.files.Resolve(path)
	if err != nil {
		return 0
	}
	info, err := os.Stat(real)
	if err != nil || !info.Mode().IsRegular() {
		return 0
	}
	return info.Size()
}

// Invalidate demande de nouvelles mesures, après un transfert par exemple.
func (l *Library) Invalidate() {
	l.mu.Lock()
	defer l.mu.Unlock()
	for dir, m := range l.sizes {
		m.at = time.Time{}
		l.sizes[dir] = m
	}
}

// fillSizes donne les tailles connues et mesure les autres en arrière-plan : parcourir un
// gros jeu sur une carte SD prend du temps.
func (l *Library) fillSizes(games []Game) {
	l.mu.Lock()
	defer l.mu.Unlock()
	var todo []string
	for i := range games {
		dir := games[i].dir
		if dir == "" {
			continue
		}
		m, known := l.sizes[dir]
		games[i].Size, games[i].Measuring = m.size, !known
		if time.Since(m.at) > sizeFreshness && !slices.Contains(todo, dir) {
			todo = append(todo, dir)
		}
	}
	if l.measuring || len(todo) == 0 {
		return
	}
	l.measuring = true
	go func() {
		for _, dir := range todo {
			at := time.Now() // un transfert pendant la mesure la laisse dater d'avant lui
			size := dirSize(dir)
			l.mu.Lock()
			l.sizes[dir] = measured{size, at}
			l.mu.Unlock()
		}
		l.mu.Lock()
		l.measuring = false
		l.mu.Unlock()
	}()
}

func dirSize(root string) (total int64) {
	_ = filepath.WalkDir(root, func(_ string, d fs.DirEntry, err error) error {
		if err == nil && d.Type().IsRegular() {
			if info, err := d.Info(); err == nil {
				total += info.Size()
			}
		}
		return nil
	})
	return total
}
