package pace

import (
	"bytes"
	"context"
	"io"
	"sync/atomic"
	"testing"
	"time"
)

func TestDebit(t *testing.T) {
	var rate atomic.Int64
	l := &Limiter{Rate: rate.Load}
	read := func(size int) time.Duration {
		t.Helper()
		start := time.Now()
		n, err := io.Copy(io.Discard, struct{ io.Reader }{l.Reader(context.Background(), bytes.NewReader(make([]byte, size)))})
		if err != nil || n != int64(size) {
			t.Fatal(n, err)
		}
		return time.Since(start)
	}
	if took := read(8 << 20); took > time.Second {
		t.Error("sans limite", took)
	}
	rate.Store(1 << 20)
	if took := read(512 << 10); took < 300*time.Millisecond || took > 2*time.Second {
		t.Error("un demi-mégaoctet à un mégaoctet par seconde :", took)
	}
	go func() {
		time.Sleep(200 * time.Millisecond)
		rate.Store(0)
	}()
	if took := read(8 << 20); took > 3*time.Second {
		t.Error("limite retirée pendant le transfert :", took)
	}
	rate.Store(1)
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	if err := l.Wait(ctx, 1000); err == nil {
		t.Error("l'annulation doit interrompre l'attente")
	}
}
