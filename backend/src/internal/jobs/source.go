package jobs

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"time"

	"deckdrop/internal/vfs"
)

// patience est le temps pendant lequel une coupure est supportée sans aucun progrès.
const patience = 10 * time.Minute

var errModified = errors.New("modifié pendant la copie")

// source lit un fichier à copier. Après une coupure, elle reprend au même octet.
type source struct {
	ctx   context.Context
	j     *job
	fs    vfs.FS
	from  vfs.Entry
	seen  vfs.Entry // version lue : taille et date ne doivent plus changer
	to    string
	body  io.ReadCloser
	at    int64 // prochain octet
	best  int64 // plus loin jamais atteint
	again bool  // déjà ouvert une fois
	cut   bool  // en reprise après une coupure
	fatal error
}

// partialName change avec le contenu : on ne reprend jamais une autre version du fichier.
func (j *job) partialName(to string, size int64, modified time.Time) string {
	sum := sha256.Sum256(fmt.Appendf(nil, "%s\x00%s\x00%d\x00%d", j.ID, to, size, modified.UnixNano()))
	return hex.EncodeToString(sum[:12])
}

func (s *source) Partial() string    { return s.j.partialName(s.to, s.from.Size, s.from.Modified) }
func (s *source) Start() int64       { return s.j.log.position(s.to) }
func (s *source) Saved(offset int64) { s.j.log.add(line{Saved: s.to, At: offset}) }

func (s *source) Read(b []byte) (int, error) {
	for {
		if err := s.j.gate(s.ctx); err != nil {
			return 0, err
		}
		if s.fatal != nil {
			return 0, s.fatal
		}
		n, err := s.read(s.j.slice(b))
		if n > 0 {
			s.at += int64(n)
			s.j.moved.Add(int64(n))
			s.j.heard.Store(time.Now().UnixNano())
			if s.at > s.best {
				s.best = s.at
				if s.cut {
					s.cut = false
					s.j.alive()
				}
			}
			return n, s.j.slow(s.ctx, n)
		}
		if err == nil {
			continue
		}
		s.close()
		if err == io.EOF {
			if s.at >= s.from.Size {
				return 0, io.EOF
			}
			err = fmt.Errorf("%w : %w", vfs.ErrLost, io.ErrUnexpectedEOF)
		}
		s.cut = true
		if err := s.j.hold(s.ctx, err); err != nil {
			s.fatal = err
			return 0, err
		}
	}
}

func (s *source) read(b []byte) (int, error) {
	if s.body == nil {
		// La date d'une liste est parfois moins précise que celle du fichier : pour un
		// serveur, la comparaison se fait entre deux demandes identiques.
		exact := s.j.Src == vfs.Deck || s.from.Size >= 4<<20
		if !s.again && s.at == 0 && (s.j.Src == vfs.Deck || !exact) {
			s.seen = s.from
		} else {
			now, err := s.fs.Stat(s.ctx, s.from.Path)
			if err != nil {
				return 0, err
			}
			if s.seen.Name == "" {
				s.seen = now
				if s.j.Src == vfs.Deck {
					s.seen = s.from
				}
			}
			if now.Size != s.from.Size || (exact && !now.Modified.Equal(s.seen.Modified)) {
				return 0, errModified
			}
		}
		body, err := s.fs.Open(s.ctx, s.from.Path, s.at)
		if err != nil {
			return 0, err
		}
		s.body, s.again = body, true
	}
	return s.body.Read(b)
}

func (s *source) close() {
	if s.body != nil {
		s.body.Close()
		s.body = nil
	}
}

func (s *source) Rewind(offset int64) {
	s.close()
	s.j.moved.Add(offset - s.at)
	s.at = offset
	if offset > s.best {
		s.best = offset
	}
}

func (s *source) Retry(err error) error {
	if s.fatal != nil {
		return s.fatal
	}
	s.cut = true
	return s.j.hold(s.ctx, err)
}

// hold attend après une coupure. Tout le travail partage la même patience : mille
// fichiers n'attendent pas chacun leur tour un serveur éteint.
func (j *job) hold(ctx context.Context, err error) error {
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if !errors.Is(err, vfs.ErrLost) {
		return err
	}
	now := time.Now()
	var since time.Duration
	j.set(func() {
		if j.down.IsZero() {
			j.down = now
		}
		since = now.Sub(j.down)
	})
	if since > patience {
		return err
	}
	select {
	case <-time.After(min(max(since/4, time.Second), 20*time.Second)):
	case <-ctx.Done():
		return ctx.Err()
	}
	return j.gate(ctx)
}

func (j *job) alive() { j.set(func() { j.down = time.Time{} }) }

// insist recommence une opération sans effet durable tant que la liaison est coupée.
func (j *job) insist(ctx context.Context, do func() error) error {
	for {
		err := do()
		if err == nil || !errors.Is(err, vfs.ErrLost) {
			return err
		}
		if err := j.hold(ctx, err); err != nil {
			return err
		}
	}
}

func (j *job) stat(ctx context.Context, f vfs.FS, p string) (e vfs.Entry, err error) {
	err = j.insist(ctx, func() error { e, err = f.Stat(ctx, p); return err })
	return e, err
}

// gate laisse passer un travail actif et retient un travail en pause.
func (j *job) gate(ctx context.Context) error {
	for !j.active.Load() {
		j.manager.mu.Lock()
		changed := j.changed
		ok := j.active.Load()
		j.manager.mu.Unlock()
		if ok {
			break
		}
		select {
		case <-changed:
		case <-ctx.Done():
			return ctx.Err()
		}
		j.alive() // la pause ne compte pas dans la patience
	}
	return ctx.Err()
}
