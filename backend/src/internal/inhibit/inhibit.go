// Package inhibit demande à SteamOS de rester éveillé pendant les transferts.
package inhibit

import (
	"bytes"
	"io"
	"os/exec"
	"strings"
	"sync"
	"time"
)

const (
	linger = 30 * time.Second // évite de relâcher entre deux fichiers
	settle = 700 * time.Millisecond
)

type State string

const (
	Idle   State = "idle"
	Active State = "active"
	Denied State = "denied"
)

type Inhibitor struct {
	command []string

	mu     sync.Mutex
	users  int
	stdin  io.Closer
	timer  *time.Timer
	state  State
	detail string
}

func New() *Inhibitor {
	// cat se termine dès que son entrée se ferme : aucun verrou ne survit à DeckDrop.
	return &Inhibitor{state: Idle, command: []string{
		"systemd-inhibit", "--what=sleep:idle", "--mode=block",
		"--who=DeckDrop", "--why=Transfert de fichiers en cours", "cat",
	}}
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
	if i.stdin == nil && i.state != Denied {
		i.start()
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

// start suppose le verrou détenu.
func (i *Inhibitor) start() {
	cmd := exec.Command(i.command[0], i.command[1:]...)
	var output bytes.Buffer
	cmd.Stdout, cmd.Stderr = io.Discard, &output
	stdin, err := cmd.StdinPipe()
	if err == nil {
		err = cmd.Start()
	}
	if err != nil {
		i.state, i.detail = Denied, err.Error()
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
			i.state, i.detail = Denied, strings.TrimSpace(output.String())
		}
	}()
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
	time.Sleep(settle)
	return i.Status()
}
