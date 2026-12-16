package remote

import (
	"bytes"
	"context"
	"crypto/rand"
	"errors"
	"io"
	"net"
	"path"
	"sync/atomic"
	"testing"
	"time"

	"deckdrop/internal/vfs"
)

// source imite le lecteur des travaux : il se replace et compte les reprises.
type source struct {
	*bytes.Reader
	rewinds []int64
	retries int
}

func (s *source) Partial() string { return "essai" }
func (s *source) Start() int64    { return 0 }
func (s *source) Saved(int64)     {}

func (s *source) Rewind(offset int64) {
	s.rewinds = append(s.rewinds, offset)
	_, _ = s.Seek(offset, io.SeekStart)
}

func (s *source) Retry(err error) error {
	if s.retries++; s.retries > 20 || !errors.Is(err, vfs.ErrLost) {
		return err
	}
	time.Sleep(50 * time.Millisecond)
	return nil
}

// fragile coupe la liaison quand les liaisons ont transporté assez d'octets.
type fragile struct {
	net.Conn
	left *atomic.Int64
}

func (f fragile) Write(b []byte) (int, error) {
	if f.left.Load() > 0 && f.left.Add(-int64(len(b))) <= 0 {
		f.Conn.Close()
	}
	return f.Conn.Write(b)
}

func TestRepriseEcriture(t *testing.T) {
	data := make([]byte, 24<<20)
	_, _ = rand.Read(data)
	for name, srv := range servers(t) {
		if name == "webdav" || name == "s3" {
			continue
		}
		t.Run(name, func(t *testing.T) {
			var left atomic.Int64
			left.Store(10 << 20)
			ordinary := dial
			defer func() { dial = ordinary }()
			dial = func(ctx context.Context, address string) (net.Conn, error) {
				c, err := ordinary(ctx, address)
				return fragile{c, &left}, err
			}
			ctx := context.Background()
			s, _ := open(t)
			f, err := s.Get(save(t, s, srv.config).ID)
			if err != nil {
				t.Fatal(err)
			}
			file := path.Join(srv.dir, "reprise "+time.Now().Format("150405.000")+".bin")
			r := &source{Reader: bytes.NewReader(data)}
			modified := time.Now().Add(-time.Hour)
			if err := f.Create(ctx, file, r, int64(len(data)), modified, false); err != nil {
				t.Fatal(err)
			}
			defer f.DeleteFile(ctx, file)
			if len(r.rewinds) != 1 || r.rewinds[0] < 4<<20 || r.rewinds[0] > 11<<20 {
				t.Fatal("pas de reprise au même endroit :", r.rewinds)
			}
			body, err := f.Open(ctx, file, 0)
			if err != nil {
				t.Fatal(err)
			}
			defer body.Close()
			if got, err := io.ReadAll(body); err != nil || !bytes.Equal(got, data) {
				t.Fatal("fichier altéré", len(got), err)
			}
			if e, _ := f.Stat(ctx, file); name != "ftp" && name != "ftps" && e.Modified.Sub(modified).Abs() > 2*time.Second {
				t.Fatal("date perdue :", e.Modified, modified)
			}
		})
	}
}
