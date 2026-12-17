package jobs

import (
	"context"
	"fmt"
	"path"
	"strings"
	"time"

	"deckdrop/internal/vfs"
)

// split découpe un chemin relatif ; vide, il n'a aucun élément.
func split(p string) []string {
	if p == "" {
		return nil
	}
	return strings.Split(p, "/")
}

// checkOnly vérifie la sélection d'une synchronisation ou d'une extraction partielle.
func (s *Spec) checkOnly() error {
	if s.Kind == "sync" && (len(s.Only) == 0 || s.Conflict != "replace" && s.Conflict != "skip") {
		return ErrRequest
	}
	if len(s.Only) == 0 {
		return nil
	}
	if (s.Kind != "sync" && s.Kind != "extract") || len(s.Paths) != 1 {
		return ErrRequest
	}
	for _, p := range append([]string{s.Base}, s.Only...) {
		for _, part := range split(p) {
			if vfs.CheckName(part) != nil {
				return fmt.Errorf("%w : chemin refusé", ErrRequest)
			}
		}
	}
	for _, p := range s.Only {
		if p == "" || s.Base != "" && !strings.HasPrefix(p, s.Base+"/") {
			return ErrRequest
		}
	}
	return nil
}

// selection reconnaît vite un chemin choisi, parmi des milliers.
type selection struct {
	exact   map[string]bool
	parents map[string]bool // dossiers à traverser pour y arriver
}

func (j *job) selection() *selection {
	j.choose.Do(func() {
		j.chosen = &selection{map[string]bool{}, map[string]bool{}}
		for _, p := range j.Only {
			j.chosen.exact[p] = true
			for up := path.Dir(p); up != "." && !j.chosen.parents[up]; up = path.Dir(up) {
				j.chosen.parents[up] = true
			}
		}
	})
	return j.chosen
}

// wants dit si une synchronisation doit s'occuper de cet élément du dossier root.
func (j *job) wants(root string, e vfs.Entry) bool {
	if j.Kind != "sync" {
		return true
	}
	rel := strings.TrimPrefix(strings.TrimPrefix(e.Path, root), "/")
	if e.Dir {
		return !e.Link && j.selection().parents[rel]
	}
	return !e.Link && j.selection().exact[rel]
}

// picked dit si un élément d'archive est choisi, directement ou par un dossier qui le contient.
func (j *job) picked(parts []string) bool {
	if len(j.Only) == 0 {
		return true
	}
	for i := range parts {
		if j.selection().exact[strings.Join(parts[:i+1], "/")] {
			return true
		}
	}
	return false
}

// Member est un élément d'archive, tel que la page le montre.
type Member struct {
	Path     string    `json:"path"`
	Dir      bool      `json:"dir,omitempty"`
	Size     int64     `json:"size"`
	Modified time.Time `json:"modified,omitzero"`
}

const maxMembers = 50_000

var errEnough = fmt.Errorf("liste pleine")

// Les seules erreurs de lecture d'archive que la page distingue.
var (
	ErrEncrypted = errEncrypted
	ErrPassword  = errPassword
	ErrArchive   = errArchive
)

// Contents liste une archive sans rien extraire. real est un chemin déjà vérifié ; more
// indique une liste coupée.
func Contents(ctx context.Context, real string, password Secret) (list []Member, more bool, err error) {
	match := archiveName.FindStringSubmatch(path.Base(real))
	if match == nil {
		return nil, false, vfs.ErrUnsupported
	}
	list = []Member{}
	err = walkArchive(real, match[2], string(password), func(m member) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		parts, err := inside(m.name)
		if err != nil || len(parts) == 0 || m.special {
			return nil
		}
		if len(list) == maxMembers {
			return errEnough
		}
		list = append(list, Member{strings.Join(parts, "/"), m.dir, max(0, m.size), m.modified})
		return nil
	})
	if err == errEnough {
		return list, true, nil
	}
	return list, false, err
}
