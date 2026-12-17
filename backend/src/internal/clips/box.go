package clips

import (
	"encoding/binary"
	"errors"
	"io"
	"os"
)

var ErrFormat = errors.New("clip illisible")

// Les boîtes d'un fichier MP4 commencent par leur longueur et leur nom.

const maxHead = 64 << 20 // au-delà, l'en-tête annoncé est faux

// each parcourt les boîtes contenues dans b.
func each(b []byte, visit func(name string, body []byte) error) error {
	for len(b) >= 8 {
		size, head := uint64(binary.BigEndian.Uint32(b)), uint64(8)
		if size == 1 && len(b) >= 16 {
			size, head = binary.BigEndian.Uint64(b[8:]), 16
		} else if size == 0 {
			size = uint64(len(b))
		}
		if size < head || size > uint64(len(b)) {
			return ErrFormat
		}
		if err := visit(string(b[4:8]), b[head:size]); err != nil {
			return err
		}
		b = b[size:]
	}
	return nil
}

// find donne le contenu de la première boîte atteinte par ce chemin.
func find(b []byte, names ...string) []byte {
	for _, want := range names {
		var got []byte
		_ = each(b, func(name string, body []byte) error {
			if name == want && got == nil {
				got = body
			}
			return nil
		})
		if got == nil {
			return nil
		}
		b = got
	}
	return b
}

// eachTop parcourt les boîtes d'un fichier sans lire leur contenu. Un fichier coupé
// s'arrête à la dernière boîte entière.
func eachTop(f *os.File, visit func(name string, body, size int64) error) error {
	info, err := f.Stat()
	if err != nil {
		return err
	}
	for at := int64(0); at+8 <= info.Size(); {
		var h [16]byte
		if n, err := f.ReadAt(h[:], at); n < 8 {
			return err
		}
		size, head := int64(binary.BigEndian.Uint32(h[:])), int64(8)
		if size == 1 {
			size, head = int64(binary.BigEndian.Uint64(h[8:])), 16
		} else if size == 0 {
			size = info.Size() - at
		}
		if size < head {
			return ErrFormat
		}
		if size > info.Size()-at {
			return nil
		}
		if err := visit(string(h[4:8]), at+head, size-head); err != nil {
			return err
		}
		at += size
	}
	return nil
}

func slurp(f *os.File, at, size int64) ([]byte, error) {
	if size > maxHead {
		return nil, ErrFormat
	}
	b := make([]byte, size)
	_, err := io.ReadFull(io.NewSectionReader(f, at, size), b)
	return b, err
}

// fields lit une boîte champ par champ. Une lecture hors de la boîte lève bad.
type fields struct {
	b   []byte
	bad bool
}

func (f *fields) take(n int) []byte {
	if n > len(f.b) {
		f.bad, f.b = true, nil
		return make([]byte, n)
	}
	out := f.b[:n]
	f.b = f.b[n:]
	return out
}
func (f *fields) u32() uint32 { return binary.BigEndian.Uint32(f.take(4)) }
func (f *fields) u64() uint64 { return binary.BigEndian.Uint64(f.take(8)) }

// head lit la version et les options d'une boîte « complète ».
func (f *fields) head() (version byte, flags uint32) {
	v := f.u32()
	return byte(v >> 24), v & 0xffffff
}

// long lit un nombre sur 32 ou 64 bits, selon la version de la boîte.
func (f *fields) long(version byte) uint64 {
	if version == 1 {
		return f.u64()
	}
	return uint64(f.u32())
}

// box écrit une boîte à partir de ses morceaux.
func box(name string, parts ...[]byte) []byte {
	size := 8
	for _, p := range parts {
		size += len(p)
	}
	out := make([]byte, 8, size)
	binary.BigEndian.PutUint32(out, uint32(size))
	copy(out[4:], name)
	for _, p := range parts {
		out = append(out, p...)
	}
	return out
}

func u32s(values ...uint32) []byte {
	out := make([]byte, 0, 4*len(values))
	for _, v := range values {
		out = binary.BigEndian.AppendUint32(out, v)
	}
	return out
}

func u64(v uint64) []byte { return binary.BigEndian.AppendUint64(nil, v) }
