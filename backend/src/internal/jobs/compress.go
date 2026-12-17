package jobs

import (
	"archive/tar"
	"archive/zip"
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"path"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/klauspost/compress/flate"
	"github.com/klauspost/compress/zstd"

	"deckdrop/internal/vfs"
)

var creatable = regexp.MustCompile(`(?i)^(.+)\.(zip|tar\.zst)$`)

// splitArchive sépare le nom d'une archive à créer de son format.
func splitArchive(name string) (stem, ext string) {
	if m := creatable.FindStringSubmatch(name); m != nil {
		return m[1], m[2]
	}
	return name, ""
}

// Formats déjà compressés : recommencer prendrait du temps pour rien.
var dense = regexp.MustCompile(`(?i)\.(zip|rar|7z|gz|tgz|xz|txz|bz2|zst|jpe?g|png|webp|avif|gif|mp4|m4v|mkv|webm|mov|mp3|m4a|aac|ogg|opus|flac|chd|cso|rvz|wbfs)$`)

// packed est un élément à ranger dans l'archive, sous ce nom.
type packed struct {
	vfs.Entry
	inside string
}

// piped donne à l'archive en cours d'écriture un nom de fichier partiel stable.
type piped struct {
	io.Reader
	name string
}

func (p piped) Partial() string { return p.name }

// compress range les éléments choisis dans une seule archive. Après un arrêt, elle est
// refaite depuis le début : une archive ne se complète pas.
func (j *job) compress(ctx context.Context, src, dst vfs.FS) error {
	target, err := j.archivePath(ctx, dst)
	if err != nil {
		return err
	}
	_, format := splitArchive(target)
	zipped := strings.EqualFold(format, "zip")

	var list []packed
	var walk func(e vfs.Entry, inside string) error
	walk = func(e vfs.Entry, inside string) error {
		if err := j.gate(ctx); err != nil {
			return err
		}
		if e.Path == target {
			return nil
		}
		if e.Link && zipped { // un lien ne survit pas au passage par Windows
			j.skipped.Add(1)
			return nil
		}
		list = append(list, packed{e, inside})
		if e.Link {
			j.files.Add(1)
			return nil
		}
		if !e.Dir {
			j.files.Add(1)
			j.bytes.Add(e.Size)
			return nil
		}
		children, err := src.List(ctx, e.Path)
		if err != nil {
			j.failed(e.Path, err)
			return nil
		}
		for _, c := range children {
			if err := walk(c, inside+"/"+c.Name); err != nil {
				return err
			}
		}
		return nil
	}
	var tops []string
	for _, p := range j.Paths {
		e, err := src.Stat(ctx, p)
		if err != nil {
			j.failed(p, err)
			continue
		}
		// Deux éléments choisis dans des dossiers différents peuvent porter le même nom.
		name := e.Name
		for i := 1; slices.Contains(tops, name); i++ {
			name = vfs.Numbered(e.Name, i, e.Dir)
		}
		tops = append(tops, name)
		if err := walk(e, name); err != nil {
			return err
		}
	}
	if len(list) == 0 {
		return errEmpty
	}

	partial := j.partialName(target, 0, j.Created)
	j.log.add(line{Begin: target, Partial: partial})
	out, in := io.Pipe()
	packing := make(chan struct{})
	go func() {
		defer close(packing)
		w := bufio.NewWriterSize(in, 1<<20)
		var err error
		if zipped {
			err = j.zip(ctx, src, list, w)
		} else {
			err = j.tar(ctx, src, list, w)
		}
		if err == nil {
			err = w.Flush()
		}
		in.CloseWithError(err)
	}()
	err = dst.Create(ctx, target, piped{out, partial}, -1, time.Now(), j.Conflict == "replace")
	out.CloseWithError(errors.Join(err, io.ErrClosedPipe)) // libère l'écriture si Create a renoncé
	<-packing
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if err != nil {
		return err
	}
	j.landed(dst, target)
	return j.guarantee(dst)
}

// archivePath choisit le nom final. Un nom retenu avant un arrêt est gardé, sauf s'il a été
// pris depuis : seule l'option « remplacer » écrase.
func (j *job) archivePath(ctx context.Context, dst vfs.FS) (string, error) {
	known := j.log.item(j.Paths[0]).target
	target := known
	if target == "" {
		target = path.Join(j.Dir, j.Name)
	}
	_, err := dst.Stat(ctx, target)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return "", err
	}
	if err == nil && j.Conflict != "replace" {
		if known == "" && j.Conflict != "rename" {
			return "", fs.ErrExist
		}
		stem, ext := splitArchive(path.Join(j.Dir, j.Name))
		for i := 1; err == nil; i++ {
			target = fmt.Sprintf("%s (%d).%s", stem, i, ext)
			_, err = dst.Stat(ctx, target)
		}
		if !errors.Is(err, fs.ErrNotExist) {
			return "", err
		}
	}
	j.log.add(line{Item: j.Paths[0], Target: target})
	return target, nil
}

func permissions(e vfs.Entry) fs.FileMode {
	if e.Dir || strings.ContainsRune(e.Mode, 'x') {
		return 0o755
	}
	return 0o644
}

// content ouvre un fichier à ranger. Illisible, il est signalé sans arrêter le reste.
func (j *job) content(ctx context.Context, src vfs.FS, e packed) io.ReadCloser {
	j.set(func() { j.Current = e.Name })
	in, err := src.Open(ctx, e.Path, 0)
	if err != nil {
		j.failed(e.Path, err)
		return nil
	}
	return in
}

// packedOne compte un fichier rangé, et signale celui qui a changé de taille entre-temps.
func (j *job) packedOne(e packed, size int64) {
	if size != e.Size {
		j.failed(e.Path, errModified)
		return
	}
	j.filesDone.Add(1)
}

func (j *job) zip(ctx context.Context, src vfs.FS, list []packed, w io.Writer) error {
	z := zip.NewWriter(w)
	z.RegisterCompressor(zip.Deflate, func(w io.Writer) (io.WriteCloser, error) { return flate.NewWriter(w, flate.DefaultCompression) })
	for _, e := range list {
		h := &zip.FileHeader{Name: e.inside, Modified: e.Modified, Method: zip.Deflate}
		h.SetMode(permissions(e.Entry))
		if e.Dir {
			h.Name += "/"
			h.Method = zip.Store
			h.SetMode(permissions(e.Entry) | fs.ModeDir)
			if _, err := z.CreateHeader(h); err != nil {
				return err
			}
			continue
		}
		if dense.MatchString(e.Name) {
			h.Method = zip.Store
		}
		in := j.content(ctx, src, e)
		if in == nil {
			continue
		}
		out, err := z.CreateHeader(h)
		var n int64
		if err == nil {
			n, err = io.Copy(out, &counter{ctx: ctx, j: j, r: in})
		}
		in.Close()
		if err != nil {
			return err
		}
		j.packedOne(e, n)
	}
	return z.Close()
}

func (j *job) tar(ctx context.Context, src vfs.FS, list []packed, w io.Writer) error {
	// Deux cœurs au plus : un jeu tourne peut-être en même temps.
	z, err := zstd.NewWriter(w, zstd.WithEncoderConcurrency(2))
	if err != nil {
		return err
	}
	t := tar.NewWriter(z)
	for _, e := range list {
		h := &tar.Header{Name: e.inside, ModTime: e.Modified, Mode: int64(permissions(e.Entry)), Typeflag: tar.TypeReg, Size: e.Size}
		switch {
		case e.Link:
			l, ok := src.(vfs.Linker)
			if !ok {
				j.skipped.Add(1)
				continue
			}
			if h.Linkname, err = l.Readlink(e.Path); err != nil {
				j.failed(e.Path, err)
				continue
			}
			h.Typeflag, h.Size = tar.TypeSymlink, 0
		case e.Dir:
			h.Typeflag, h.Size, h.Name = tar.TypeDir, 0, h.Name+"/"
		}
		if h.Typeflag != tar.TypeReg {
			if err := t.WriteHeader(h); err != nil {
				return err
			}
			if e.Link {
				j.filesDone.Add(1)
			}
			continue
		}
		in := j.content(ctx, src, e)
		if in == nil {
			continue
		}
		err := t.WriteHeader(h)
		var n int64
		if err == nil {
			n, err = io.Copy(t, io.LimitReader(&counter{ctx: ctx, j: j, r: in}, e.Size))
		}
		in.Close()
		if err != nil {
			return err
		}
		j.packedOne(e, n)
		// La taille est déjà annoncée : un fichier raccourci est complété par des zéros.
		if _, err := io.CopyN(t, zeros{}, e.Size-n); err != nil {
			return err
		}
	}
	if err := t.Close(); err != nil {
		return err
	}
	return z.Close()
}

type zeros struct{}

func (zeros) Read(b []byte) (int, error) {
	clear(b)
	return len(b), nil
}
