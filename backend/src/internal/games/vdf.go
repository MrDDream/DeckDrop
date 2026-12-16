package games

import (
	"bytes"
	"encoding/binary"
	"errors"
	"strings"
)

var errFormat = errors.New("fichier Steam illisible")

// node est un bloc VDF. Les clés sont en minuscules : Steam n'est pas constant.
type node struct {
	values   map[string]string
	children map[string]*node
	order    []string // ordre des sous-blocs
}

func newNode() *node { return &node{values: map[string]string{}, children: map[string]*node{}} }

func (n *node) child(name string) *node {
	if c := n.children[name]; c != nil {
		return c
	}
	return newNode()
}

func (n *node) add(name string, c *node) {
	if _, ok := n.children[name]; !ok {
		n.order = append(n.order, name)
	}
	n.children[name] = c
}

// parseText lit le format texte de Steam (.vdf, .acf).
func parseText(raw string) (*node, error) {
	p := &textParser{raw: raw}
	root, err := p.block(0)
	if err != nil {
		return nil, err
	}
	return root, nil
}

type textParser struct {
	raw string
	pos int
}

func (p *textParser) block(depth int) (*node, error) {
	if depth > 64 {
		return nil, errFormat
	}
	n := newNode()
	for {
		key, kind := p.token()
		switch {
		case kind == 0 && depth == 0, kind == '}' && depth > 0:
			return n, nil
		case kind != 's':
			return nil, errFormat
		}
		key = strings.ToLower(key)
		value, kind := p.token()
		switch kind {
		case 's':
			n.values[key] = value
		case '{':
			c, err := p.block(depth + 1)
			if err != nil {
				return nil, err
			}
			n.add(key, c)
		default:
			return nil, errFormat
		}
	}
}

// token renvoie 's' pour un texte, '{', '}' ou 0 en fin de fichier.
func (p *textParser) token() (string, byte) {
	for p.pos < len(p.raw) {
		switch c := p.raw[p.pos]; {
		case c == ' ' || c == '\t' || c == '\r' || c == '\n':
			p.pos++
		case c == '/' && strings.HasPrefix(p.raw[p.pos:], "//"):
			end := strings.IndexByte(p.raw[p.pos:], '\n')
			if end < 0 {
				p.pos = len(p.raw)
			} else {
				p.pos += end
			}
		case c == '{' || c == '}':
			p.pos++
			return "", c
		case c == '"':
			p.pos++
			var b strings.Builder
			for p.pos < len(p.raw) && p.raw[p.pos] != '"' {
				if p.raw[p.pos] == '\\' && p.pos+1 < len(p.raw) {
					p.pos++
					switch p.raw[p.pos] {
					case 'n':
						b.WriteByte('\n')
					case 't':
						b.WriteByte('\t')
					default:
						b.WriteByte(p.raw[p.pos])
					}
				} else {
					b.WriteByte(p.raw[p.pos])
				}
				p.pos++
			}
			p.pos++
			return b.String(), 's'
		default:
			start := p.pos
			for p.pos < len(p.raw) && !strings.ContainsRune(" \t\r\n{}\"", rune(p.raw[p.pos])) {
				p.pos++
			}
			return p.raw[start:p.pos], 's'
		}
	}
	return "", 0
}

// parseBinary lit le format binaire de shortcuts.vdf.
func parseBinary(raw []byte) (*node, error) {
	n, _, err := binaryBlock(raw, 0)
	return n, err
}

func binaryBlock(raw []byte, depth int) (*node, []byte, error) {
	if depth > 64 {
		return nil, nil, errFormat
	}
	n := newNode()
	text := func() (string, error) {
		i := bytes.IndexByte(raw, 0)
		if i < 0 {
			return "", errFormat
		}
		s := string(raw[:i])
		raw = raw[i+1:]
		return s, nil
	}
	for {
		if len(raw) == 0 {
			if depth == 0 {
				return n, nil, nil
			}
			return nil, nil, errFormat
		}
		kind := raw[0]
		raw = raw[1:]
		if kind == 8 {
			return n, raw, nil
		}
		key, err := text()
		if err != nil {
			return nil, nil, err
		}
		key = strings.ToLower(key)
		switch kind {
		case 0:
			c, rest, err := binaryBlock(raw, depth+1)
			if err != nil {
				return nil, nil, err
			}
			raw = rest
			n.add(key, c)
		case 1:
			if n.values[key], err = text(); err != nil {
				return nil, nil, err
			}
		case 2, 3, 4, 6, 7:
			size := 4
			if kind == 7 {
				size = 8
			}
			if len(raw) < size {
				return nil, nil, errFormat
			}
			if size == 4 {
				n.values[key] = utoa(binary.LittleEndian.Uint32(raw))
			}
			raw = raw[size:]
		default:
			return nil, nil, errFormat
		}
	}
}
