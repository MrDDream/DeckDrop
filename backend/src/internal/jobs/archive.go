package jobs

import (
	"archive/tar"
	"archive/zip"
	"bufio"
	"compress/bzip2"
	"compress/gzip"
	"context"
	"errors"
	"io"
	"io/fs"
	"log"
	"os"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/bodgit/sevenzip"
	"github.com/klauspost/compress/zstd"
	"github.com/nwaples/rardecode/v2"
	"github.com/ulikunitz/xz"
	"golang.org/x/text/encoding/charmap"
)

// Une archive peut réclamer beaucoup de mémoire pour se décompresser.
const maxDictionary = 512 << 20

// Le premier groupe donne le nom du dossier d'extraction, le second le format.
var archiveName = regexp.MustCompile(`(?i)^(.+?)(?:\.part0*1)?\.(zip|rar|7z|tar|tar\.(?:gz|xz|bz2|zst)|tgz|txz|tbz2?|tzst)$`)

// member est un élément d'archive. Son contenu n'est lisible que pendant son tour.
type member struct {
	name      string
	dir       bool
	special   bool // lien ou fichier spécial : jamais recréé
	encrypted bool
	exec      bool
	size      int64 // -1 si l'archive ne le dit pas
	modified  time.Time
	open      func() (io.ReadCloser, error)
}

type visitor func(member) error

// walkArchive parcourt l'archive dans l'ordre. real est un chemin déjà vérifié.
func walkArchive(real, format, password string, visit visitor) error {
	var err error
	switch format = strings.ToLower(format); format {
	case "zip":
		err = walkZip(real, password, visit)
	case "rar":
		err = walkRar(real, password, visit)
	case "7z":
		err = walk7z(real, password, visit)
	default:
		err = walkTar(real, format, visit)
	}
	if errors.Is(err, rardecode.ErrArchiveEncrypted) || errors.Is(err, rardecode.ErrArchivedFileEncrypted) {
		return errEncrypted
	}
	if errors.Is(err, rardecode.ErrBadPassword) {
		return errPassword
	}
	return err
}

// tried est la taille lue pour vérifier un mot de passe avant de créer quoi que ce soit.
const tried = 32 << 20

// unlocks dit si le mot de passe ouvre ce fichier. Certains formats ne s'en aperçoivent
// qu'à la somme de contrôle, donc à la fin.
func (m member) unlocks() bool {
	in, err := m.open()
	if err != nil {
		return false
	}
	defer in.Close()
	_, err = io.CopyN(io.Discard, in, tried)
	return err == nil || err == io.EOF
}

// broken garde la cause dans le journal, et montre un message simple.
func broken(err error) error {
	if errors.Is(err, rardecode.ErrArchiveEncrypted) || errors.Is(err, rardecode.ErrBadPassword) || errors.Is(err, errEncrypted) || errors.Is(err, errPassword) || errors.Is(err, context.Canceled) || errors.Is(err, fs.ErrNotExist) || errors.Is(err, fs.ErrPermission) {
		return err
	}
	var seven *sevenzip.ReadError
	if errors.As(err, &seven) && seven.Encrypted {
		return errEncrypted
	}
	log.Printf("archive : %v", err)
	return errArchive
}

func walkZip(real, password string, visit visitor) error {
	r, err := zip.OpenReader(real)
	if err != nil {
		return broken(err)
	}
	defer r.Close()
	for _, f := range r.File {
		name := f.Name
		if !utf8.ValidString(name) { // ancien codage des fichiers ZIP
			name, _ = charmap.CodePage437.NewDecoder().String(name)
		}
		// Certains outils Windows écrivent des « \ », interdits par le format.
		name = strings.ReplaceAll(name, `\`, "/")
		mode := f.Mode()
		m := member{
			name: name, dir: mode.IsDir() || strings.HasSuffix(name, "/"), encrypted: f.Flags&1 != 0, exec: mode&0o111 != 0,
			size: int64(f.UncompressedSize64), modified: f.Modified,
			open: func() (io.ReadCloser, error) { return openZip(f, password) },
		}
		m.special = !m.dir && !mode.IsRegular()
		if err := visit(m); err != nil {
			return err
		}
	}
	return nil
}

func walkRar(real, password string, visit visitor) error {
	options := []rardecode.Option{rardecode.MaxDictionarySize(maxDictionary)}
	if password != "" { // vide, il serait essayé quand même
		options = append(options, rardecode.Password(password))
	}
	r, err := rardecode.OpenReader(real, options...)
	if err != nil {
		return broken(err)
	}
	defer r.Close()
	for {
		h, err := r.Next()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return broken(err)
		}
		mode := h.Mode()
		m := member{
			name: h.Name, dir: h.IsDir, encrypted: h.Encrypted || h.HeaderEncrypted, exec: mode&0o111 != 0,
			special: !h.IsDir && (h.LinkType != 0 || !mode.IsRegular()), size: h.UnPackedSize, modified: h.ModificationTime,
			open: func() (io.ReadCloser, error) { return io.NopCloser(r), nil },
		}
		if h.UnKnownSize {
			m.size = -1
		}
		if err := visit(m); err != nil {
			return err
		}
	}
}

func walk7z(real, password string, visit visitor) error {
	r, err := sevenzip.OpenReaderWithPassword(real, password)
	if err != nil {
		if err := broken(err); err == errEncrypted && password != "" {
			return errPassword
		}
		return broken(err)
	}
	defer r.Close()
	// Le chiffrement ne se voit qu'à la lecture : on essaie un fichier avant d'annoncer la liste.
	for _, f := range r.File {
		if f.UncompressedSize == 0 || f.FileInfo().IsDir() {
			continue
		}
		if password != "" {
			if !(member{open: f.Open}).unlocks() {
				return errPassword
			}
			break
		}
		in, err := f.Open()
		if err == nil {
			_, err = in.Read(make([]byte, 1))
			in.Close()
		}
		if err != nil && err != io.EOF && broken(err) == errEncrypted {
			return errEncrypted
		}
		break
	}
	for _, f := range r.File {
		mode := f.Mode()
		m := member{
			name: strings.ReplaceAll(f.Name, `\`, "/"), dir: f.FileInfo().IsDir(), exec: mode&0o111 != 0,
			size: int64(f.UncompressedSize), modified: f.Modified, open: f.Open,
		}
		m.special = !m.dir && !mode.IsRegular()
		if err := visit(m); err != nil {
			return err
		}
	}
	return nil
}

func walkTar(real, format string, visit visitor) error {
	file, err := os.Open(real)
	if err != nil {
		return err
	}
	defer file.Close()
	var in io.Reader = bufio.NewReaderSize(file, 1<<20)
	switch format {
	case "tar.gz", "tgz":
		in, err = gzip.NewReader(in)
	case "tar.xz", "txz":
		in, err = xz.NewReader(in)
	case "tar.bz2", "tbz", "tbz2":
		in = bzip2.NewReader(in)
	case "tar.zst", "tzst":
		var z *zstd.Decoder
		if z, err = zstd.NewReader(in, zstd.WithDecoderMaxMemory(maxDictionary), zstd.WithDecoderConcurrency(1)); err == nil {
			defer z.Close()
			in = z
		}
	}
	if err != nil {
		return broken(err)
	}
	r := tar.NewReader(in)
	for {
		h, err := r.Next()
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return broken(err)
		}
		m := member{
			name: h.Name, dir: h.Typeflag == tar.TypeDir, special: h.Typeflag != tar.TypeDir && h.Typeflag != tar.TypeReg, exec: h.Mode&0o111 != 0,
			size: h.Size, modified: h.ModTime, open: func() (io.ReadCloser, error) { return io.NopCloser(r), nil },
		}
		if err := visit(m); err != nil {
			return err
		}
	}
}
