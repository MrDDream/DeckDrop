// Package pace limite le débit des échanges avec le réseau, tous transferts confondus.
package pace

import (
	"context"
	"io"
	"sync"
	"time"
)

// Limiter partage un même débit entre tous ceux qui l'utilisent.
type Limiter struct {
	// Rate donne le débit permis en octets par seconde, 0 pour aucun. Il peut changer à
	// tout moment.
	Rate func() int64

	mu   sync.Mutex
	next time.Time // moment où le réseau redevient libre
}

// Avance permise après un silence : assez pour ne pas hacher un transfert.
const burst = 100 * time.Millisecond

// Attente au plus longue d'une seule fois : un débit relevé entre-temps se voit vite.
const step = time.Second

// Wait retient n octets déjà échangés le temps qu'ils auraient dû prendre.
func (l *Limiter) Wait(ctx context.Context, n int) error {
	if l == nil || n <= 0 {
		return nil
	}
	rate := l.Rate()
	if rate <= 0 {
		return nil
	}
	l.mu.Lock()
	now := time.Now()
	if early := now.Add(-burst); l.next.Before(early) {
		l.next = early
	}
	l.next = l.next.Add(time.Duration(float64(n) / float64(rate) * float64(time.Second)))
	until := l.next
	l.mu.Unlock()
	for {
		left := time.Until(until)
		if left <= 0 {
			return nil
		}
		select {
		case <-time.After(min(left, step)):
		case <-ctx.Done():
			return ctx.Err()
		}
		if l.Rate() <= 0 { // limite retirée pendant l'attente
			l.mu.Lock()
			l.next = time.Time{}
			l.mu.Unlock()
			return nil
		}
	}
}

// Piece est la plus grosse lecture quand le débit est limité : de petits pas restent réguliers.
const Piece = 64 << 10

type reader struct {
	ctx context.Context
	l   *Limiter
	in  io.Reader
}

// Reader lit in sans dépasser le débit permis.
func (l *Limiter) Reader(ctx context.Context, in io.Reader) io.Reader {
	if l == nil {
		return in
	}
	return &reader{ctx, l, in}
}

func (r *reader) Read(b []byte) (int, error) {
	if len(b) > Piece && r.l.Rate() > 0 {
		b = b[:Piece]
	}
	n, err := r.in.Read(b)
	if wait := r.l.Wait(r.ctx, n); wait != nil && err == nil {
		err = wait
	}
	return n, err
}
