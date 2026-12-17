// Package steam fait ajouter et régler des jeux par le client Steam, à travers le panneau du plugin :
// modifier shortcuts.vdf pendant que Steam tourne serait perdu.
package steam

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"sync"
	"time"
)

const patience = 15 * time.Second

var (
	ErrSilent = errors.New("Steam n'a pas répondu")
	ErrFailed = errors.New("Steam a refusé la demande")
)

// Tool est un outil de compatibilité, Proton par exemple.
type Tool struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type Shortcut struct {
	Name    string `json:"name"`
	Exe     string `json:"exe"`
	Dir     string `json:"dir"`
	Options string `json:"options"`
	Tool    string `json:"tool"` // vide : aucun
}

type answer struct {
	result json.RawMessage
	err    string
}

type Client struct {
	emit func(event string, data any)

	mu      sync.Mutex
	waiting map[string]chan answer
}

func New(emit func(event string, data any)) *Client {
	return &Client{emit: emit, waiting: map[string]chan answer{}}
}

func (c *Client) ask(ctx context.Context, action string, data, into any) error {
	id, reply := rand.Text(), make(chan answer, 1)
	c.mu.Lock()
	c.waiting[id] = reply
	c.mu.Unlock()
	defer func() {
		c.mu.Lock()
		delete(c.waiting, id)
		c.mu.Unlock()
	}()
	c.emit("steam", map[string]any{"id": id, "action": action, "data": data})
	limit := time.NewTimer(patience)
	defer limit.Stop()
	select {
	case a := <-reply:
		if a.err != "" {
			return errors.Join(ErrFailed, errors.New(a.err))
		}
		return json.Unmarshal(a.result, into)
	case <-limit.C:
		return ErrSilent
	case <-ctx.Done():
		return ctx.Err()
	}
}

// Answer reçoit la réponse du panneau. Une réponse tardive est ignorée.
func (c *Client) Answer(id string, result json.RawMessage, problem string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if reply := c.waiting[id]; reply != nil {
		delete(c.waiting, id)
		reply <- answer{result, problem}
	}
}

// Tools demande à Steam ses versions de Proton. known est l'identifiant de jeux connus :
// Steam ne répond que pour un jeu donné.
func (c *Client) Tools(ctx context.Context, known []uint32) ([]Tool, error) {
	ctx, cancel := context.WithTimeout(ctx, patience/3) // facultatif : ne retarde pas l'ajout
	defer cancel()
	tools := []Tool{}
	err := c.ask(ctx, "tools", map[string]any{"apps": known}, &tools)
	return tools, err
}

// App désigne un jeu de la bibliothèque. Steam règle autrement les raccourcis non Steam.
type App struct {
	ID    uint32 `json:"app"`
	Steam bool   `json:"steam"`
}

type launch struct {
	App
	Options string `json:"options"`
}

// Options lit les options de lancement d'un jeu.
func (c *Client) Options(ctx context.Context, app App) (string, error) {
	var out struct {
		Options *string `json:"options"`
	}
	if err := c.ask(ctx, "options", app, &out); err != nil {
		return "", err
	}
	if out.Options == nil { // surtout pas « aucune option » : l'enregistrer effacerait les vraies
		return "", ErrFailed
	}
	return *out.Options, nil
}

// SetOptions remplace les options de lancement. Le panneau les relit avant de répondre.
func (c *Client) SetOptions(ctx context.Context, app App, options string) error {
	var out any
	return c.ask(ctx, "set_options", launch{app, options}, &out)
}

// SetCover remplace la jaquette d'un jeu par une image JPEG ou PNG.
func (c *Client) SetCover(ctx context.Context, app App, image []byte, kind string) error {
	var out any
	return c.ask(ctx, "set_cover", map[string]any{"app": app.ID, "image": image, "type": kind}, &out)
}

// ClearCover rend à un jeu la jaquette donnée par Steam.
func (c *Client) ClearCover(ctx context.Context, app App) error {
	var out any
	return c.ask(ctx, "clear_cover", app, &out)
}

func (c *Client) Add(ctx context.Context, s Shortcut) (uint32, error) {
	var out struct {
		App uint32 `json:"app"`
	}
	if err := c.ask(ctx, "add", s, &out); err != nil {
		return 0, err
	}
	if out.App == 0 {
		return 0, ErrFailed
	}
	return out.App, nil
}
