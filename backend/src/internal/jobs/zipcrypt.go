package jobs

import (
	"archive/zip"
	"bufio"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/pbkdf2"
	"crypto/sha1"
	"crypto/subtle"
	"encoding/binary"
	"errors"
	"hash"
	"hash/crc32"
	"io"

	"github.com/klauspost/compress/flate"
	"github.com/klauspost/compress/zstd"
)

// La bibliothèque de Go ne lit pas les ZIP protégés. Deux protections existent : celle
// d'origine, et l'AES de WinZip et 7-Zip (https://www.winzip.com/en/support/aes-encryption/).

const methodAES = 99

// openZip ouvre un fichier de l'archive, protégé ou non.
func openZip(f *zip.File, password string) (io.ReadCloser, error) {
	if f.Flags&1 == 0 {
		return f.Open()
	}
	if password == "" {
		return nil, errEncrypted
	}
	raw, err := f.OpenRaw()
	if err != nil {
		return nil, err
	}
	method, check := f.Method, true
	var plain io.Reader
	if method == methodAES {
		plain, method, check, err = openAES(f, raw, password)
	} else {
		plain, err = openClassic(f, raw, password)
	}
	if err != nil {
		return nil, err
	}
	out := &unlocked{below: plain, left: int64(f.UncompressedSize64), want: f.CRC32, check: check, sum: crc32.NewIEEE()}
	switch method {
	case zip.Store:
		out.r = io.NopCloser(plain)
	case zip.Deflate:
		out.r = flate.NewReader(bufio.NewReader(plain))
	case zstd.ZipMethodWinZip:
		z, err := zstd.NewReader(plain, zstd.WithDecoderMaxMemory(maxDictionary), zstd.WithDecoderConcurrency(1))
		if err != nil {
			return nil, err
		}
		out.r = z.IOReadCloser()
	default:
		return nil, zip.ErrAlgorithm
	}
	return out, nil
}

// unlocked contrôle ce qui a été déchiffré, une fois la fin atteinte.
type unlocked struct {
	r     io.ReadCloser
	below io.Reader
	left  int64
	want  uint32
	check bool
	sum   hash.Hash32
}

func (u *unlocked) Close() error { return u.r.Close() }

func (u *unlocked) Read(b []byte) (int, error) {
	n, err := u.r.Read(b)
	u.sum.Write(b[:n])
	u.left -= int64(n)
	if err != io.EOF {
		return n, err
	}
	// Le décompresseur s'arrête parfois avant la signature finale.
	if _, err := io.Copy(io.Discard, u.below); err != nil {
		return n, err
	}
	if u.left != 0 || (u.check && u.sum.Sum32() != u.want) {
		return n, zip.ErrChecksum
	}
	return n, io.EOF
}

// classic est le chiffrement d'origine du format ZIP.
type classic struct {
	r    io.Reader
	keys [3]uint32
}

func openClassic(f *zip.File, raw io.Reader, password string) (io.Reader, error) {
	c := &classic{r: raw, keys: [3]uint32{0x12345678, 0x23456789, 0x34567890}}
	for _, b := range []byte(password) {
		c.update(b)
	}
	head := make([]byte, 12)
	if _, err := io.ReadFull(c, head); err != nil {
		return nil, err
	}
	// Le dernier octet de l'en-tête vient de la somme de contrôle, ou de l'heure si elle
	// n'était pas encore connue.
	if head[11] != byte(f.CRC32>>24) && (f.Flags&8 == 0 || head[11] != byte(f.ModifiedTime>>8)) {
		return nil, errPassword
	}
	return c, nil
}

func (c *classic) update(b byte) {
	step := func(crc uint32, b byte) uint32 { return crc32.IEEETable[byte(crc)^b] ^ crc>>8 }
	c.keys[0] = step(c.keys[0], b)
	c.keys[1] = (c.keys[1]+c.keys[0]&0xff)*134775813 + 1
	c.keys[2] = step(c.keys[2], byte(c.keys[1]>>24))
}

func (c *classic) Read(b []byte) (int, error) {
	n, err := c.r.Read(b)
	for i := range b[:n] {
		t := c.keys[2] | 2
		b[i] ^= byte(uint16(t) * uint16(t^1) >> 8)
		c.update(b[i])
	}
	return n, err
}

var errForged = errors.New("signature de l'archive incorrecte")

// openAES renvoie aussi la vraie compression, et si la somme de contrôle est utilisable.
func openAES(f *zip.File, raw io.Reader, password string) (r io.Reader, method uint16, check bool, err error) {
	var version uint16
	var strength byte
	for extra := f.Extra; len(extra) >= 4; {
		id, size := binary.LittleEndian.Uint16(extra), int(binary.LittleEndian.Uint16(extra[2:]))
		if len(extra) < 4+size {
			break
		}
		if body := extra[4 : 4+size]; id == 0x9901 && size >= 7 {
			version, strength, method = binary.LittleEndian.Uint16(body), body[4], binary.LittleEndian.Uint16(body[5:])
		}
		extra = extra[4+size:]
	}
	if strength < 1 || strength > 3 {
		return nil, 0, false, zip.ErrFormat
	}
	key := 8 + 8*int(strength)
	salt := make([]byte, key/2)
	proof := make([]byte, 2)
	const seal = 10
	length := int64(f.CompressedSize64) - int64(len(salt)+len(proof)+seal)
	if length < 0 {
		return nil, 0, false, zip.ErrFormat
	}
	if _, err := io.ReadFull(raw, salt); err != nil {
		return nil, 0, false, err
	}
	if _, err := io.ReadFull(raw, proof); err != nil {
		return nil, 0, false, err
	}
	derived, err := pbkdf2.Key(sha1.New, password, salt, 1000, 2*key+2)
	if err != nil {
		return nil, 0, false, err
	}
	if subtle.ConstantTimeCompare(derived[2*key:], proof) != 1 {
		return nil, 0, false, errPassword
	}
	block, err := aes.NewCipher(derived[:key])
	if err != nil {
		return nil, 0, false, err
	}
	// La seconde version du format n'enregistre plus la somme de contrôle.
	return &sealed{raw: raw, left: length, block: block, mac: hmac.New(sha1.New, derived[key:2*key]), used: aes.BlockSize}, method, version == 1, nil
}

// sealed déchiffre l'AES en mode compteur petit-boutiste, que Go ne propose pas.
type sealed struct {
	raw    io.Reader
	left   int64
	block  cipher.Block
	mac    hash.Hash
	count  uint64
	stream [aes.BlockSize]byte
	used   int
	done   bool
}

func (s *sealed) Read(b []byte) (int, error) {
	if s.left == 0 {
		if !s.done {
			seal := make([]byte, 10)
			if _, err := io.ReadFull(s.raw, seal); err != nil {
				return 0, io.ErrUnexpectedEOF
			}
			if !hmac.Equal(seal, s.mac.Sum(nil)[:10]) {
				return 0, errForged
			}
			s.done = true
		}
		return 0, io.EOF
	}
	n, err := s.raw.Read(b[:min(int64(len(b)), s.left)])
	s.left -= int64(n)
	s.mac.Write(b[:n])
	for i := range b[:n] {
		if s.used == aes.BlockSize {
			s.count++
			var counter [aes.BlockSize]byte
			binary.LittleEndian.PutUint64(counter[:], s.count)
			s.block.Encrypt(s.stream[:], counter[:])
			s.used = 0
		}
		b[i] ^= s.stream[s.used]
		s.used++
	}
	if err == io.EOF && s.left > 0 {
		err = io.ErrUnexpectedEOF
	} else if err == io.EOF {
		err = nil
	}
	return n, err
}
