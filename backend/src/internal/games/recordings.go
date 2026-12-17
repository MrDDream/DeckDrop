package games

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"

	"deckdrop/internal/clips"
)

var (
	clipDir  = regexp.MustCompile(`^clip_(\d+)_(\d{8}_\d{6})`)
	recordTo = regexp.MustCompile(`"BackgroundRecordPath"\s+"([^"]+)"`)
	// Caractères refusés par Windows ou par une carte SD.
	forbidden = regexp.MustCompile(`[<>:"/\\|?*\x00-\x1f]+`)
)

// Clip est une vidéo enregistrée avec Steam. Elle se présente comme un fichier MP4 posé à
// côté de son dossier, mais ce fichier n'existe pas : le paquet clips le fabrique à la lecture.
type Clip struct {
	Path  string // chemin du MP4 fictif
	Dir   string // dossier des morceaux
	Thumb string
	Taken time.Time
	app   string
}

// clipFolders liste les dossiers « clips » de tous les comptes, y compris celui choisi dans
// les réglages de Steam. Les enregistrements en arrière-plan n'y sont pas : Steam les efface seul.
func (l *Library) clipFolders() []string {
	var out []string
	root := l.files.SteamRoot()
	if root == "" {
		return nil
	}
	users, _ := filepath.Glob(filepath.Join(root, "userdata/[0-9]*"))
	for _, u := range users {
		places := []string{filepath.Join(u, "gamerecordings")}
		if raw, err := os.ReadFile(filepath.Join(u, "config/localconfig.vdf")); err == nil {
			if m := recordTo.FindSubmatch(raw); m != nil && filepath.IsAbs(string(m[1])) {
				places = append(places, string(m[1]))
			}
		}
		for _, p := range places {
			if dir, err := l.files.ResolveDir(filepath.Join(p, "clips")); err == nil && !slices.Contains(out, dir) {
				out = append(out, dir)
			}
		}
	}
	return out
}

func (l *Library) clips() []Clip {
	var out []Clip
	for _, folder := range l.clipFolders() {
		items, _ := os.ReadDir(folder)
		for _, item := range items {
			m := clipDir.FindStringSubmatch(item.Name())
			if m == nil || !item.IsDir() {
				continue
			}
			taken, err := time.ParseInLocation("20060102_150405", m[2], time.UTC)
			if err != nil {
				continue
			}
			full := filepath.Join(folder, item.Name())
			thumb := filepath.Join(full, "thumbnail.jpg")
			if info, err := os.Lstat(thumb); err != nil || !info.Mode().IsRegular() {
				thumb = ""
			}
			sessions, _ := filepath.Glob(filepath.Join(full, "video/*/session.mpd"))
			if direct := filepath.Join(full, "session.mpd"); len(sessions) == 0 {
				if _, err := os.Stat(direct); err == nil {
					sessions = []string{direct}
				}
			}
			for i, s := range sessions {
				name := full + ".mp4"
				if i > 0 { // l'enregistrement s'est interrompu puis a repris
					name = fmt.Sprintf("%s (%d).mp4", full, i+1)
				}
				dir, err := l.files.ResolveDir(filepath.Dir(s))
				if err != nil {
					continue
				}
				out = append(out, Clip{Path: name, Dir: dir, Thumb: thumb, Taken: taken, app: m[1]})
			}
		}
	}
	return out
}

// Clip retrouve une vidéo par le chemin de son MP4 fictif, avec un nom de fichier lisible.
func (l *Library) Clip(path string) (Clip, string, bool) {
	if filepath.Ext(path) != ".mp4" || !clipDir.MatchString(filepath.Base(path)) {
		return Clip{}, "", false
	}
	for _, c := range l.clips() {
		if c.Path == path {
			return c, clipName(l.names()[c.app], c), true
		}
	}
	return Clip{}, "", false
}

func clipName(game string, c Clip) string {
	game = strings.Trim(strings.Join(strings.Fields(forbidden.ReplaceAllString(game, " ")), " "), " .")
	if game == "" {
		game = "Steam " + c.app
	}
	part := ""
	if i := strings.LastIndex(c.Path, " ("); i >= 0 {
		part = strings.TrimSuffix(c.Path[i:], ".mp4")
	}
	return game + " " + c.Taken.Local().Format("2006-01-02 15.04.05") + part + ".mp4"
}

func (l *Library) clipShots(names map[string]string) []Shot {
	var out []Shot
	for _, c := range l.clips() {
		if size := clips.Size(c.Dir); size > 0 {
			out = append(out, Shot{Name: clipName(names[c.app], c), Path: c.Path, Size: size, Taken: c.Taken, App: c.app, Game: names[c.app], Video: true, Seconds: clips.Seconds(c.Dir), Thumb: c.Thumb})
		}
	}
	return out
}
