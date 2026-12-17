package clips

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"io"
	"math/rand"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"testing/iotest"
	"time"
)

// Clip de 6 secondes fait par ffmpeg, qui nomme ses morceaux comme Steam.
const sample6 = "testdata/fg_620_20260102_030405"

var day = time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)

func copyOf(t *testing.T, without ...string) string {
	dir := t.TempDir()
	items, _ := os.ReadDir(sample6)
next:
	for _, item := range items {
		for _, w := range without {
			if item.Name() == w {
				continue next
			}
		}
		raw, _ := os.ReadFile(filepath.Join(sample6, item.Name()))
		os.WriteFile(filepath.Join(dir, item.Name()), raw, 0o644)
	}
	return dir
}

func bytesOf(t *testing.T, dir string) []byte {
	t.Helper()
	m, err := Open(dir, day)
	if err != nil {
		t.Fatal(err)
	}
	raw, err := io.ReadAll(m.Reader())
	if err != nil || int64(len(raw)) != m.Size {
		t.Fatal(len(raw), m.Size, err)
	}
	return raw
}

// traks lit les pistes du MP4 : durée en millisecondes, nombre d'images, contenu complet.
func traks(t *testing.T, raw []byte) (spans [][]uint32, sums [][32]byte) {
	t.Helper()
	ids := map[uint32]bool{}
	_ = each(find(raw, "moov"), func(name string, trak []byte) error {
		if name != "trak" {
			return nil
		}
		tkhd, stbl := find(trak, "tkhd"), find(trak, "mdia", "minf", "stbl")
		id := binary.BigEndian.Uint32(tkhd[12:])
		if ids[id] {
			t.Error("deux pistes portent le même numéro")
		}
		ids[id] = true
		sizes, places, groups := find(stbl, "stsz"), find(stbl, "stco"), find(stbl, "stsc")
		n := binary.BigEndian.Uint32(sizes[8:])
		sum, at, entry := sha256.New(), uint32(0), 0
		for c := uint32(0); c < binary.BigEndian.Uint32(places[4:]); c++ {
			for entry+1 < int(binary.BigEndian.Uint32(groups[4:])) && binary.BigEndian.Uint32(groups[8+12*(entry+1):]) <= c+1 {
				entry++
			}
			from := binary.BigEndian.Uint32(places[8+4*c:])
			for i := uint32(0); i < binary.BigEndian.Uint32(groups[12+12*entry:]); i++ {
				size := binary.BigEndian.Uint32(sizes[12+4*at:])
				sum.Write(raw[from : from+size])
				from += size
				at++
			}
		}
		if at != n {
			t.Errorf("%d images rangées sur %d", at, n)
		}
		elst := find(trak, "edts", "elst")
		var late uint32
		if binary.BigEndian.Uint32(elst[4:]) == 2 {
			late = binary.BigEndian.Uint32(elst[8:])
		}
		spans = append(spans, []uint32{binary.BigEndian.Uint32(tkhd[20:]), n, late})
		sums = append(sums, [32]byte(sum.Sum(nil)))
		return nil
	})
	return
}

func TestAssemblage(t *testing.T) {
	raw := bytesOf(t, sample6)
	spans, sums := traks(t, raw)
	if len(spans) != 2 || spans[0][0] != 6000 || spans[0][1] != 90 || spans[1][0] != 6000 || spans[0][2] != 0 || spans[1][2] != 0 {
		t.Fatal(spans)
	}
	// Les données sont celles des morceaux, dans l'ordre.
	for stream, want := range sums {
		sum := sha256.New()
		names, _ := filepath.Glob(filepath.Join(sample6, "chunk-stream"+string(rune('0'+stream))+"-*"))
		for _, name := range names {
			f, _ := os.Open(name)
			_ = eachTop(f, func(name string, at, size int64) error {
				if name == "mdat" {
					io.Copy(sum, io.NewSectionReader(f, at, size))
				}
				return nil
			})
			f.Close()
		}
		if [32]byte(sum.Sum(nil)) != want {
			t.Error("contenu différent dans la piste", stream)
		}
	}
	if created := binary.BigEndian.Uint32(find(raw, "moov", "mvhd")[4:]); int64(created)-2082844800 != day.Unix() {
		t.Error("date", created)
	}
	if Seconds(sample6) != 6 || Size(sample6) < 30_000 {
		t.Error(Seconds(sample6), Size(sample6))
	}
}

func TestLectureParMorceaux(t *testing.T) {
	raw := bytesOf(t, sample6)
	m, _ := Open(sample6, day)
	if err := iotest.TestReader(m.Reader(), raw); err != nil {
		t.Error(err)
	}
	for range 200 {
		from := rand.Intn(len(raw))
		n := rand.Intn(len(raw)-from) + 1
		r := m.Reader()
		r.Seek(int64(from), io.SeekStart)
		got := make([]byte, n)
		if _, err := io.ReadFull(r, got); err != nil || !bytes.Equal(got, raw[from:from+n]) {
			t.Fatal(from, n, err)
		}
		r.Close()
	}
}

func TestClipIncomplet(t *testing.T) {
	// Début effacé, comme un clip taillé dans un long enregistrement : il repart de zéro.
	spans, _ := traks(t, bytesOf(t, copyOf(t, "chunk-stream0-00001.m4s", "chunk-stream1-00001.m4s")))
	if spans[0][1] != 60 || spans[0][0] < 4000 || spans[0][0] > 4200 || spans[0][0]-spans[0][2] != 4000 {
		t.Error("début effacé", spans)
	}
	// Trou au milieu : la suite garde sa place.
	spans, _ = traks(t, bytesOf(t, copyOf(t, "chunk-stream0-00002.m4s")))
	if spans[0][1] != 60 || spans[0][0] != 6000 {
		t.Error("trou", spans)
	}
	// Sans son.
	if spans, _ = traks(t, bytesOf(t, copyOf(t, "init-stream1.m4s"))); len(spans) != 1 {
		t.Error("sans son", spans)
	}
	// Dernier morceau coupé net.
	dir := copyOf(t)
	last := filepath.Join(dir, "chunk-stream0-00003.m4s")
	os.Truncate(last, 3000)
	if spans, _ = traks(t, bytesOf(t, dir)); spans[0][1] != 60 {
		t.Error("coupé", spans)
	}
}

func TestClipAbime(t *testing.T) {
	if _, err := Open(copyOf(t, "init-stream0.m4s"), day); err != ErrFormat {
		t.Error("sans image :", err)
	}
	// Un petit fichier qui annonce des milliards d'images ne doit pas remplir la mémoire.
	raw, _ := os.ReadFile(filepath.Join(sample6, "init-stream0.m4s"))
	head, err := newTrack(raw)
	if err != nil {
		t.Fatal(err)
	}
	full := box("trun", u32s(0, 1<<20))
	traf := slices.Concat(box("tfhd", u32s(0x10, head.id, 0)), bytes.Repeat(full, 500))
	if err := head.fragment(traf, "", 0, 0, 1<<40); err != ErrFormat || len(head.sizes) > maxSamples {
		t.Error("images annoncées sans limite", err, len(head.sizes))
	}
	// Aucun octet faux ne doit faire planter le serveur.
	for _, name := range []string{"init-stream0.m4s", "chunk-stream0-00002.m4s"} {
		dir := copyOf(t)
		raw, _ := os.ReadFile(filepath.Join(dir, name))
		for i := 0; i < min(len(raw), 1200); i++ {
			bad := bytes.Clone(raw)
			bad[i] ^= 0xff
			os.WriteFile(filepath.Join(dir, name), bad, 0o644)
			if m, err := Open(dir, day); err == nil {
				io.Copy(io.Discard, m.Reader())
			}
		}
	}
}

func TestHevcPourApple(t *testing.T) {
	stsd := append(append(u32s(0, 1), box("hev1", make([]byte, 78), box("hvcC", []byte{1}))...), 0)
	init := box("moov", box("trak", box("tkhd", make([]byte, 84)), box("mdia",
		box("mdhd", u32s(0, 0, 0, 90000, 0, 0)), box("hdlr", u32s(0, 0), []byte("vide")), box("minf", box("stbl", box("stsd", stsd))))))
	track, err := newTrack(init)
	if err != nil || string(track.stsd[12:16]) != "hvc1" {
		t.Fatal(err)
	}
}
