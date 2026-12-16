// Package control dialogue avec le plugin Decky, en JSON par ligne sur stdin et stdout.
package control

import (
	"bufio"
	"encoding/json"
	"errors"
	"io"
	"sync"
)

type request struct {
	ID     int64           `json:"id"`
	Method string          `json:"method"`
	Params json.RawMessage `json:"params"`
}

type Handler func(params json.RawMessage) (any, error)

type Conn struct {
	mu      sync.Mutex
	out     *json.Encoder
	methods map[string]Handler
}

func New(out io.Writer) *Conn {
	return &Conn{out: json.NewEncoder(out), methods: map[string]Handler{}}
}

func (c *Conn) Handle(method string, h Handler) { c.methods[method] = h }

// Emit envoie un événement spontané au plugin.
func (c *Conn) Emit(event string, data any) { c.write(map[string]any{"event": event, "data": data}) }

func (c *Conn) write(v any) {
	c.mu.Lock()
	defer c.mu.Unlock()
	_ = c.out.Encode(v)
}

// Serve traite les commandes jusqu'à la fermeture de l'entrée, donc du plugin.
func (c *Conn) Serve(in io.Reader) error {
	scanner := bufio.NewScanner(in)
	for scanner.Scan() {
		var r request
		if err := json.Unmarshal(scanner.Bytes(), &r); err != nil {
			continue
		}
		h := c.methods[r.Method]
		if h == nil {
			h = func(json.RawMessage) (any, error) { return nil, errors.New("commande inconnue") }
		}
		result, err := h(r.Params)
		if err != nil {
			c.write(map[string]any{"id": r.ID, "error": err.Error()})
			continue
		}
		c.write(map[string]any{"id": r.ID, "result": result})
	}
	return scanner.Err()
}
