// Package inhibit demande à SteamOS de rester éveillé pendant les transferts.
package inhibit

import (
	"bytes"
	"io"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	linger = 30 * time.Second // évite de relâcher entre deux fichiers
	settle = 700 * time.Millisecond
	// Après un refus : la session du Deck peut s'ouvrir après le démarrage du plugin.
	retry = time.Minute
)

type State string

const (
	Idle   State = "idle"
	Active State = "active"
	Denied State = "denied"
)

type Inhibitor struct {
	commands [][]string // essayées dans l'ordre

	mu     sync.Mutex
	users  int
	stdin  io.Closer
	timer  *time.Timer
	state  State
	detail string
	denied time.Time
}

func New() *Inhibitor {
	// cat se termine dès que son entrée se ferme : aucun verrou ne survit à DeckDrop.
	lock := []string{
		"systemd-inhibit", "--what=sleep:idle", "--mode=block",
		"--who=DeckDrop", "--why=Transfert de fichiers en cours", "cat",
	}
	// Decky lance les plugins hors de la session du Deck, et SteamOS n'accorde ce verrou
	// qu'à elle : la demande passe donc par le gestionnaire de services de l'utilisateur.
	session := []string{"systemd-run", "--user", "--pipe", "--quiet", "--wait", "--collect"}
	return &Inhibitor{state: Idle, commands: [][]string{append(session, lock...), lock}}
}

// Hold garde le Deck éveillé jusqu'à l'appel de la fonction renvoyée.
func (i *Inhibitor) Hold() (release func()) {
	i.mu.Lock()
	defer i.mu.Unlock()
	i.users++
	if i.timer != nil {
		i.timer.Stop()
		i.timer = nil
	}
	if i.stdin == nil && (i.state != Denied || time.Since(i.denied) > retry) {
		i.start(0)
	}
	return sync.OnceFunc(i.release)
}

func (i *Inhibitor) release() {
	i.mu.Lock()
	defer i.mu.Unlock()
	if i.users--; i.users > 0 {
		return
	}
	var t *time.Timer
	t = time.AfterFunc(linger, func() {
		i.mu.Lock()
		defer i.mu.Unlock()
		if i.timer == t && i.users == 0 {
			i.timer = nil
			i.stop()
		}
	})
	i.timer = t
}

// start essaie la commande n, puis les suivantes si elle est refusée. Le verrou est détenu.
func (i *Inhibitor) start(n int) {
	command := i.commands[n]
	cmd := exec.Command(command[0], command[1:]...)
	if os.Getenv("XDG_RUNTIME_DIR") == "" {
		cmd.Env = append(os.Environ(), "XDG_RUNTIME_DIR=/run/user/"+strconv.Itoa(os.Getuid()))
	}
	var output bytes.Buffer
	cmd.Stdout, cmd.Stderr = io.Discard, &output
	stdin, err := cmd.StdinPipe()
	if err == nil {
		err = cmd.Start()
	}
	if err != nil {
		i.refused(n, err.Error())
		return
	}
	i.stdin, i.state, i.detail = stdin, Active, ""
	started := time.Now()
	go func() {
		err := cmd.Wait()
		i.mu.Lock()
		defer i.mu.Unlock()
		if i.stdin != stdin {
			return // arrêt demandé
		}
		i.stdin, i.state = nil, Idle
		// Une fin immédiate signifie que SteamOS a refusé : inutile d'insister.
		if err != nil && time.Since(started) < settle*10 {
			i.refused(n, strings.TrimSpace(output.String()))
		}
	}()
}

func (i *Inhibitor) refused(n int, detail string) {
	if n+1 < len(i.commands) {
		i.start(n + 1)
		return
	}
	i.state, i.detail, i.denied = Denied, detail, time.Now()
}

func (i *Inhibitor) stop() {
	if i.stdin != nil {
		i.stdin.Close()
		i.stdin, i.state = nil, Idle
	}
}

func (i *Inhibitor) Close() {
	i.mu.Lock()
	defer i.mu.Unlock()
	i.stop()
}

func (i *Inhibitor) Status() (State, string) {
	i.mu.Lock()
	defer i.mu.Unlock()
	return i.state, i.detail
}

// Test demande brièvement le verrou pour savoir si SteamOS l'accorde.
func (i *Inhibitor) Test() (State, string) {
	i.mu.Lock()
	if i.state == Denied {
		i.state, i.detail = Idle, ""
	}
	i.mu.Unlock()
	release := i.Hold()
	defer release()
	// Chaque commande a le temps d'être refusée.
	time.Sleep(settle * time.Duration(len(i.commands)))
	return i.Status()
}
