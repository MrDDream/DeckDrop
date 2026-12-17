// Package script lance un script du Deck dans un terminal virtuel et garde sa sortie.
package script

import (
	"bufio"
	"context"
	"crypto/rand"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
	"unicode/utf8"
)

const (
	kept      = 1 << 20 // sortie gardée en mémoire, la fin étant la plus utile
	maxRuns   = 4
	remember  = 20 // scripts terminés encore consultables
	graceTime = 3 * time.Second
	watch     = 150 * time.Millisecond
)

var (
	ErrKind    = errors.New("ce fichier n'est pas un script")
	ErrBusy    = errors.New("trop de scripts tournent déjà")
	ErrUnknown = errors.New("script inconnu ou oublié")
	ErrEnded   = errors.New("le script est terminé")
	// ErrVisible évite d'afficher un mot de passe dans la sortie : le script ne l'attend plus.
	ErrVisible = errors.New("le script n'attend plus de mot de passe")
)

type State struct {
	ID    string `json:"id"`
	Path  string `json:"path"`
	Text  string `json:"text"` // ce qui suit la position demandée
	Next  int64  `json:"next"`
	Lost  bool   `json:"lost"` // début de la sortie oublié
	Alive bool   `json:"alive"`
	// Secret : le script attend un mot de passe, la saisie ne doit pas être montrée.
	Secret  bool `json:"secret"`
	Stopped bool `json:"stopped"` // arrêté à la demande
	Code    int  `json:"code"`
}

type run struct {
	id, path string
	master   *os.File
	process  *os.Process

	mu      sync.Mutex
	output  []byte
	start   int64 // position du premier octet gardé
	alive   bool
	secret  bool
	stopped bool
	code    int
	changed chan struct{} // fermé puis remplacé à chaque nouveauté
}

type Runner struct {
	home  string
	awake func() func()

	mu   sync.Mutex
	runs []*run // du plus ancien au plus récent
}

func New(home string, awake func() func()) *Runner { return &Runner{home: home, awake: awake} }

// command choisit l'interpréteur comme le ferait le noyau, sans exiger le droit d'exécution.
func command(path string) ([]string, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	line, err := bufio.NewReaderSize(io.LimitReader(f, 512), 512).ReadString('\n')
	if err != nil && err != io.EOF {
		return nil, err
	}
	if rest, ok := strings.CutPrefix(line, "#!"); ok {
		program, argument, _ := strings.Cut(strings.TrimSpace(rest), " ")
		if filepath.IsAbs(program) {
			if argument = strings.TrimSpace(argument); argument != "" {
				return []string{program, argument, path}, nil
			}
			return []string{program, path}, nil
		}
	}
	switch strings.ToLower(filepath.Ext(path)) {
	case ".sh", ".bash":
		return []string{"/bin/bash", path}, nil
	case ".py":
		return []string{"/usr/bin/env", "python3", path}, nil
	}
	return nil, ErrKind
}

// environment part de zéro : celui de Decky contient ses propres bibliothèques.
func (r *Runner) environment() []string {
	user, uid := os.Getenv("USER"), strconv.Itoa(os.Getuid())
	if user == "" || user == "root" && uid != "0" {
		user = filepath.Base(r.home)
	}
	lang := os.Getenv("LANG")
	if lang == "" {
		lang = "C.UTF-8"
	}
	return []string{
		"HOME=" + r.home, "USER=" + user, "LOGNAME=" + user, "SHELL=/bin/bash", "LANG=" + lang, "TERM=dumb", "NO_COLOR=1",
		"PATH=" + r.home + "/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/bin:/usr/sbin:/bin:/sbin",
		"XDG_RUNTIME_DIR=/run/user/" + uid, "DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/" + uid + "/bus",
	}
}

// Start lance le script, ou renvoie celui qui tourne déjà pour ce fichier.
func (r *Runner) Start(path string) (string, error) {
	argv, err := command(path)
	if err != nil {
		return "", err
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	alive := 0
	for _, x := range r.runs {
		if x.living() {
			if x.path == path {
				return x.id, nil
			}
			alive++
		}
	}
	if alive >= maxRuns {
		return "", ErrBusy
	}
	master, slave, err := openTerminal()
	if err != nil {
		return "", err
	}
	defer slave.Close()
	cmd := exec.Command(argv[0], argv[1:]...)
	cmd.Dir, cmd.Env = filepath.Dir(path), r.environment()
	cmd.Stdin, cmd.Stdout, cmd.Stderr = slave, slave, slave
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true, Setctty: true}
	if err := cmd.Start(); err != nil {
		master.Close()
		return "", err
	}
	x := &run{id: rand.Text(), path: path, master: master, process: cmd.Process, alive: true, changed: make(chan struct{})}
	r.runs = append(r.runs, x)
	r.forget()
	release := r.awake()
	go func() {
		defer release()
		x.follow(cmd)
	}()
	return x.id, nil
}

// forget oublie les plus anciens scripts terminés. Le verrou est détenu.
func (r *Runner) forget() {
	extra := len(r.runs) - remember
	r.runs = slices.DeleteFunc(r.runs, func(x *run) bool {
		if extra > 0 && !x.living() {
			extra--
			return true
		}
		return false
	})
}

// follow copie la sortie jusqu'à la fin du script.
func (x *run) follow(cmd *exec.Cmd) {
	read := make(chan struct{})
	go func() {
		defer close(read)
		buffer := make([]byte, 32<<10)
		for {
			n, err := x.master.Read(buffer)
			if n > 0 {
				x.add(buffer[:n])
			}
			if err != nil { // EIO : plus aucun programme n'utilise le terminal
				return
			}
		}
	}()
	ended := make(chan struct{})
	go func() {
		tick := time.NewTicker(watch)
		defer tick.Stop()
		for {
			select {
			case <-ended:
				return
			case <-tick.C:
				x.look()
			}
		}
	}()
	_ = cmd.Wait()
	close(ended)
	// Un programme laissé en arrière-plan peut garder le terminal ouvert sans fin.
	select {
	case <-read:
	case <-time.After(500 * time.Millisecond):
	}
	x.master.Close()
	<-read
	x.mu.Lock()
	defer x.mu.Unlock()
	x.alive, x.secret, x.code = false, false, cmd.ProcessState.ExitCode()
	x.announce()
}

// announce réveille ceux qui attendent une nouveauté. Le verrou est détenu.
func (x *run) announce() {
	close(x.changed)
	x.changed = make(chan struct{})
}

func (x *run) add(data []byte) {
	x.mu.Lock()
	defer x.mu.Unlock()
	x.output = append(x.output, data...)
	if extra := len(x.output) - kept; extra > 0 {
		x.output = slices.Clone(x.output[extra:])
		x.start += int64(extra)
	}
	x.announce()
}

var prompt = regexp.MustCompile(`(?i)(password|mot de passe|passphrase)[^\n]*: ?$`)

// asks indique si le script attend un mot de passe. Un programme plein écran masque aussi la
// saisie, mais ne lit pas par lignes ; sudo peut faire de même quand il affiche des étoiles.
func (x *run) asks() bool {
	quiet, line := hidden(x.master)
	return quiet && (line || prompt.Match(x.output[max(0, len(x.output)-200):]))
}

func (x *run) look() {
	x.mu.Lock()
	defer x.mu.Unlock()
	if secret := x.alive && x.asks(); secret != x.secret {
		x.secret = secret
		x.announce()
	}
}

func (x *run) living() bool {
	x.mu.Lock()
	defer x.mu.Unlock()
	return x.alive
}

func (r *Runner) find(id string) (*run, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, x := range r.runs {
		if x.id == id {
			return x, nil
		}
	}
	return nil, ErrUnknown
}

// state décrit le script depuis la position after. Le verrou est détenu.
func (x *run) state(after int64) State {
	end := x.start + int64(len(x.output))
	s := State{ID: x.id, Path: x.path, Alive: x.alive, Secret: x.secret, Stopped: x.stopped, Code: x.code}
	after = min(max(after, 0), end)
	if after < x.start {
		after, s.Lost = x.start, true
	}
	text := x.output[after-x.start:]
	if x.alive { // un caractère coupé en deux attend sa suite
		for cut := 1; cut < utf8.UTFMax && cut <= len(text); cut++ {
			if b := text[len(text)-cut]; utf8.RuneStart(b) {
				if !utf8.FullRune(text[len(text)-cut:]) {
					text = text[:len(text)-cut]
				}
				break
			}
		}
	}
	s.Text, s.Next = string(text), after+int64(len(text))
	return s
}

// Wait renvoie la suite de la sortie dès qu'il y a du nouveau, ou après patience. secret
// est ce que l'appelant sait déjà.
func (r *Runner) Wait(ctx context.Context, id string, after int64, secret bool, patience time.Duration) (State, error) {
	x, err := r.find(id)
	if err != nil {
		return State{}, err
	}
	limit := time.NewTimer(patience)
	defer limit.Stop()
	for {
		x.mu.Lock()
		s, changed := x.state(after), x.changed
		x.mu.Unlock()
		if s.Text != "" || s.Lost || !s.Alive || s.Secret != secret {
			return s, nil
		}
		select {
		case <-changed:
		case <-limit.C:
			return s, nil
		case <-ctx.Done():
			return State{}, ctx.Err()
		}
	}
}

// Input envoie une ligne au script, comme au clavier. Elle n'est jamais journalisée.
func (r *Runner) Input(id, text string, secret bool) error {
	x, err := r.find(id)
	if err != nil {
		return err
	}
	x.mu.Lock()
	defer x.mu.Unlock()
	if !x.alive {
		return ErrEnded
	}
	if secret && !x.asks() {
		return ErrVisible
	}
	// Un retour à la ligne caché dans le texte validerait une autre question.
	text = strings.Map(func(c rune) rune {
		if c < ' ' && c != '\t' || c == 0x7f {
			return -1
		}
		return c
	}, text)
	_ = x.master.SetWriteDeadline(time.Now().Add(2 * time.Second))
	_, err = x.master.WriteString(text + "\r")
	x.secret = false // relu au prochain passage : sudo peut redemander
	x.announce()
	return err
}

// Stop demande l'arrêt, puis l'impose.
func (r *Runner) Stop(id string) error {
	x, err := r.find(id)
	if err != nil {
		return err
	}
	x.stop()
	return nil
}

func (x *run) stop() {
	x.mu.Lock()
	defer x.mu.Unlock()
	if !x.alive || x.stopped {
		return
	}
	x.stopped = true
	// Ctrl C passe par le terminal : c'est le seul moyen d'atteindre un programme lancé par
	// sudo, que l'utilisateur deck n'a pas le droit d'arrêter.
	_ = x.master.SetWriteDeadline(time.Now().Add(time.Second))
	_, _ = x.master.Write([]byte{3})
	_ = syscall.Kill(-x.process.Pid, syscall.SIGTERM)
	time.AfterFunc(graceTime, func() {
		if x.living() {
			_ = syscall.Kill(-x.process.Pid, syscall.SIGKILL)
		}
	})
}

// StopAll arrête tout, quand la fonction est désactivée.
func (r *Runner) StopAll() {
	r.mu.Lock()
	runs := slices.Clone(r.runs)
	r.mu.Unlock()
	for _, x := range runs {
		x.stop()
	}
}

// List renvoie les scripts en cours, sans leur sortie.
func (r *Runner) List() []State {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := []State{}
	for _, x := range r.runs {
		x.mu.Lock()
		if x.alive {
			out = append(out, State{ID: x.id, Path: x.path, Alive: true, Secret: x.secret})
		}
		x.mu.Unlock()
	}
	return out
}
