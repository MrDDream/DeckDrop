// Package clips assemble les enregistrements de Steam en un seul fichier MP4, sans rien
// réencoder. Steam range un clip en morceaux de quelques secondes (DASH), l'image d'un côté
// et le son de l'autre. Le MP4 n'est jamais écrit sur le disque : son en-tête est calculé,
// et le reste est lu dans les morceaux au fur et à mesure.
package clips

import (
	"bytes"
	"cmp"
	"encoding/binary"
	"errors"
	"io"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"time"
)

var (
	initName  = regexp.MustCompile(`^init-stream(\d+)\.m4s$`)
	chunkName = regexp.MustCompile(`^chunk-stream(\d+)-(\d+)\.m4s$`)
	length    = regexp.MustCompile(`mediaPresentationDuration="PT(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?"`)
)

const maxSamples = 10_000_000 // par piste : plus de 24 heures. Au-delà, le fichier est faux

// Seconds lit la durée annoncée par Steam, ou 0.
func Seconds(dir string) float64 {
	raw, err := os.ReadFile(filepath.Join(dir, "session.mpd"))
	if err != nil {
		return 0
	}
	m := length.FindSubmatch(raw)
	if m == nil {
		return 0
	}
	part := func(i int) float64 { v, _ := strconv.ParseFloat(string(m[i]), 64); return v }
	return part(1)*3600 + part(2)*60 + part(3)
}

// Size compte les octets d'un clip. Le MP4 fait presque la même taille.
func Size(dir string) int64 {
	var size int64
	items, _ := os.ReadDir(dir)
	for _, item := range items {
		if !chunkName.MatchString(item.Name()) {
			continue
		}
		if info, err := item.Info(); err == nil {
			size += info.Size()
		}
	}
	return size
}

// span est une suite d'octets à copier depuis un morceau.
type span struct {
	path string
	from int64
	size int64
	at   int64 // position dans le MP4
}

// Movie est un MP4 prêt à être lu.
type Movie struct {
	Size  int64
	head  []byte
	spans []span
}

type run struct {
	span
	samples uint32
	start   float64 // en secondes, pour alterner l'image et le son
}

type track struct {
	id               uint32
	scale            uint32
	tkhd, hdlr, minf []byte // minf sans sa table des échantillons
	mdhd, stsd       []byte
	defaults         sample
	delay            int64 // début utile annoncé par Steam
	origin           int64 // date du premier échantillon
	first            int64 // son décalage d'affichage
	next             int64
	sizes            []uint32
	times, shifts    []uint32 // paires nombre, valeur
	keys             []uint32
	every, negative  bool // que des images complètes ; décalages négatifs
	runs             []run
	firstKnown       bool
	video            bool
}

type sample struct{ duration, size, flags uint32 }

// Open prépare le MP4 d'un enregistrement. at est la date écrite dedans.
func Open(dir string, at time.Time) (*Movie, error) {
	items, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	type chunk struct {
		number int
		name   string
	}
	heads, chunks := []string{}, map[string][]chunk{}
	for _, item := range items {
		if m := initName.FindStringSubmatch(item.Name()); m != nil {
			heads = append(heads, m[1])
		} else if m := chunkName.FindStringSubmatch(item.Name()); m != nil {
			n, _ := strconv.Atoi(m[2])
			chunks[m[1]] = append(chunks[m[1]], chunk{n, item.Name()})
		}
	}
	slices.SortFunc(heads, func(a, b string) int { return cmp.Or(cmp.Compare(len(a), len(b)), cmp.Compare(a, b)) })
	var tracks []*track
	for _, stream := range heads {
		raw, err := os.ReadFile(filepath.Join(dir, "init-stream"+stream+".m4s"))
		if err != nil {
			return nil, err
		}
		t, err := newTrack(raw)
		if err != nil {
			return nil, err
		}
		list := chunks[stream]
		slices.SortFunc(list, func(a, b chunk) int { return cmp.Compare(a.number, b.number) })
		for _, c := range list {
			if err := t.read(filepath.Join(dir, c.name)); err != nil {
				return nil, err
			}
		}
		if len(t.sizes) > 0 {
			tracks = append(tracks, t)
		}
	}
	if !slices.ContainsFunc(tracks, func(t *track) bool { return t.video }) {
		return nil, ErrFormat
	}
	return assemble(tracks, at), nil
}

func newTrack(raw []byte) (*track, error) {
	moov := find(raw, "moov")
	trak := find(moov, "trak")
	mdia := find(trak, "mdia")
	t := &track{tkhd: find(trak, "tkhd"), hdlr: find(mdia, "hdlr"), mdhd: find(mdia, "mdhd"), stsd: find(mdia, "minf", "stbl", "stsd"), every: true}
	if t.tkhd == nil || t.mdhd == nil || len(t.hdlr) < 12 || len(t.stsd) < 16 {
		return nil, ErrFormat
	}
	t.video = string(t.hdlr[8:12]) == "vide"
	// Steam marque ses images HEVC « hev1 », que les appareils d'Apple refusent. Leurs
	// réglages sont déjà dans l'en-tête : « hvc1 » est tout aussi juste.
	if string(t.stsd[12:16]) == "hev1" && bytes.Contains(t.stsd, []byte("hvcC")) {
		t.stsd = slices.Clone(t.stsd)
		copy(t.stsd[12:], "hvc1")
	}
	_ = each(find(mdia, "minf"), func(name string, body []byte) error {
		if name != "stbl" {
			t.minf = append(t.minf, box(name, body)...)
		}
		return nil
	})
	f := fields{b: t.mdhd}
	v, _ := f.head()
	f.long(v)
	f.long(v)
	t.scale = f.u32()
	f = fields{b: t.tkhd}
	v, _ = f.head()
	f.long(v)
	f.long(v)
	t.id = f.u32()
	if trex := find(moov, "mvex", "trex"); trex != nil {
		f := fields{b: trex}
		f.head()
		f.u32()
		f.u32()
		t.defaults = sample{f.u32(), f.u32(), f.u32()}
	}
	if elst := find(trak, "edts", "elst"); elst != nil {
		f := fields{b: elst}
		v, _ := f.head()
		for n := f.u32(); n > 0 && !f.bad; n-- {
			f.long(v)
			var from int64
			if v == 1 {
				from = int64(f.u64())
			} else {
				from = int64(int32(f.u32()))
			}
			f.u32()
			if from >= 0 && !f.bad {
				t.delay = from
				break
			}
		}
	}
	if t.scale == 0 || f.bad {
		return nil, ErrFormat
	}
	return t, nil
}

// read ajoute les échantillons d'un morceau, sans lire les données elles-mêmes.
func (t *track) read(path string) error {
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	var moof []byte
	var moofAt int64
	return eachTop(f, func(name string, body, size int64) error {
		switch name {
		case "moof":
			moof, err = slurp(f, body, size)
			moofAt = body - 8
			return err
		case "mdat":
			if moof == nil {
				return nil
			}
			m := moof
			moof = nil
			return each(m, func(name string, traf []byte) error {
				if name != "traf" {
					return nil
				}
				return t.fragment(traf, path, moofAt, body, body+size)
			})
		}
		return nil
	})
}

func (t *track) fragment(traf []byte, path string, base, from, to int64) error {
	f := fields{b: find(traf, "tfhd")}
	_, flags := f.head()
	if f.u32() != t.id || f.bad {
		return ErrFormat
	}
	d := t.defaults
	if flags&1 != 0 {
		f.u64() // position dans un fichier d'un seul tenant : ici, chaque morceau repart de zéro
	}
	if flags&2 != 0 {
		f.u32()
	}
	if flags&8 != 0 {
		d.duration = f.u32()
	}
	if flags&0x10 != 0 {
		d.size = f.u32()
	}
	if flags&0x20 != 0 {
		d.flags = f.u32()
	}
	if f.bad {
		return ErrFormat
	}
	when := t.next
	if tfdt := find(traf, "tfdt"); tfdt != nil {
		f := fields{b: tfdt}
		v, _ := f.head()
		when = int64(f.long(v))
		if f.bad {
			return ErrFormat
		}
	}
	if len(t.sizes) == 0 {
		t.origin, t.next = when, when
	} else if gap := when - t.next; gap > 0 && gap < math.MaxUint32/2 {
		// Morceau manquant : la dernière image reste affichée, le son garde sa place.
		t.stretch(uint32(gap))
	}
	at := base
	return each(traf, func(name string, body []byte) error {
		if name != "trun" {
			return nil
		}
		f := fields{b: body}
		v, flags := f.head()
		n := f.u32()
		if n > 1<<20 || len(t.sizes)+int(n) > maxSamples { // un morceau dure quelques secondes
			return ErrFormat
		}
		if flags&1 != 0 {
			at = base + int64(int32(f.u32()))
		} else if at == base {
			at = from
		}
		firstFlags, special := uint32(0), flags&4 != 0
		if special {
			firstFlags = f.u32()
		}
		r := run{span: span{path: path, from: at}, samples: n, start: float64(t.next) / float64(t.scale)}
		for i := uint32(0); i < n; i++ {
			s := d
			if flags&0x100 != 0 {
				s.duration = f.u32()
			}
			if flags&0x200 != 0 {
				s.size = f.u32()
			}
			if flags&0x400 != 0 {
				s.flags = f.u32()
			} else if i == 0 && special {
				s.flags = firstFlags
			}
			shift := uint32(0)
			if flags&0x800 != 0 {
				shift = f.u32()
			}
			if f.bad {
				return ErrFormat
			}
			t.add(s, shift, v == 1)
			r.size += int64(s.size)
		}
		if r.from < from || r.from+r.size > to {
			return ErrFormat
		}
		at += r.size
		if n > 0 {
			t.runs = append(t.runs, r)
		}
		return nil
	})
}

func (t *track) add(s sample, shift uint32, signed bool) {
	if !t.firstKnown {
		t.first, t.firstKnown = int64(int32(shift)), true
	}
	if signed && int32(shift) < 0 {
		t.negative = true
	}
	t.sizes = append(t.sizes, s.size)
	t.times = repeat(t.times, s.duration)
	t.shifts = repeat(t.shifts, shift)
	if s.flags&0x10000 != 0 {
		t.every = false
	} else {
		t.keys = append(t.keys, uint32(len(t.sizes)))
	}
	t.next += int64(s.duration)
}

func (t *track) stretch(by uint32) {
	last := t.times[len(t.times)-1]
	if t.times[len(t.times)-2]--; t.times[len(t.times)-2] == 0 {
		t.times = t.times[:len(t.times)-2]
	}
	t.times = repeat(t.times, last+by)
	t.next += int64(by)
}

// repeat allonge une liste de paires « nombre, valeur ».
func repeat(list []uint32, value uint32) []uint32 {
	if n := len(list); n > 0 && list[n-1] == value {
		list[n-2]++
		return list
	}
	return append(list, 1, value)
}

const clock = 1000 // unité de temps du fichier : la milliseconde

func assemble(tracks []*track, at time.Time) *Movie {
	// Un clip découpé ne commence pas à zéro. Son origine est la piste la plus en avance ;
	// les autres gardent leur retard.
	begin := func(t *track) float64 {
		return float64(max(0, t.origin+t.first-t.delay)) / float64(t.scale)
	}
	base := math.Inf(1)
	for _, t := range tracks {
		base = min(base, begin(t))
	}
	var runs []*run
	for _, t := range tracks {
		for i := range t.runs {
			runs = append(runs, &t.runs[i])
		}
	}
	slices.SortStableFunc(runs, func(a, b *run) int { return cmp.Compare(a.start, b.start) })
	var data int64
	for _, r := range runs {
		r.at = data
		data += r.size
	}

	stamp := uint32(0)
	if since := at.Unix() + 2082844800; since > 0 && since < math.MaxUint32 { // secondes depuis 1904
		stamp = uint32(since)
	}
	wide := data > math.MaxUint32-maxHead
	write := func(shift int64) []byte {
		var longest uint64
		var traks []byte
		for i, t := range tracks {
			trak, d := t.trak(uint32(i+1), stamp, base, shift, wide) // Steam donne souvent le même numéro à l'image et au son
			longest = max(longest, d)
			traks = append(traks, trak...)
		}
		mvhd := slices.Concat(u32s(0, stamp, stamp, clock, uint32(min(longest, math.MaxUint32)), 0x10000, 0x1000000, 0, 0), identity, make([]byte, 24), u32s(uint32(len(tracks)+1)))
		return box("moov", box("mvhd", mvhd), traks)
	}
	ftyp := box("ftyp", []byte("isom"), u32s(0x200), []byte("isomiso2mp41"))
	// Toujours la forme longue : la taille de l'en-tête ne dépend pas de celle des données.
	start := int64(len(ftyp)+len(write(0))) + 16
	head := slices.Concat(ftyp, write(start), u32s(1), []byte("mdat"), u64(uint64(data)+16))
	m := &Movie{Size: start + data, head: head}
	for _, r := range runs {
		r.at += start
		m.spans = append(m.spans, r.span)
	}
	return m
}

var identity = u32s(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000)

func (t *track) trak(id, stamp uint32, base float64, shift int64, wide bool) ([]byte, uint64) {
	media := uint64(t.next - t.origin)
	ms := func(v float64) uint32 { return uint32(min(max(0, math.Round(v*clock)), math.MaxUint32)) }
	// Ce qu'il faut sauter au début, ou le retard à garder sur l'autre piste.
	skip := int64(math.Round(base*float64(t.scale))) + t.delay - t.origin
	var edits []byte
	count, late := uint32(1), uint32(0)
	if skip < t.first {
		late = ms(float64(t.first-skip) / float64(t.scale))
		skip = t.first
		if late > 0 {
			count = 2
			edits = u32s(late, 0xffffffff, 0x10000)
		}
	}
	skip = max(0, skip)
	useful := ms((float64(media) - float64(skip-t.first)) / float64(t.scale))
	edits = append(edits, u32s(useful, uint32(skip), 0x10000)...)
	total := late + useful

	// En-tête de piste : sa durée change, ses dimensions restent.
	f := fields{b: t.tkhd}
	v, _ := f.head()
	f.long(v)
	f.long(v)
	f.u32()
	f.u32()
	f.long(v)
	tkhd := slices.Concat(u32s(3, stamp, stamp, id, 0, total), f.b)
	f = fields{b: t.mdhd}
	v, _ = f.head()
	f.long(v)
	f.long(v)
	f.u32()
	f.long(v)
	mdhd := slices.Concat(u32s(1<<24), u64(uint64(stamp)), u64(uint64(stamp)), u32s(t.scale), u64(media), f.b)

	pairs := func(name string, version uint32, list []uint32) []byte {
		return box(name, u32s(version<<24, uint32(len(list)/2)), u32s(list...))
	}
	stbl := slices.Concat(box("stsd", t.stsd), pairs("stts", 0, t.times))
	if len(t.shifts) > 2 || t.shifts[1] != 0 {
		version := uint32(0)
		if t.negative {
			version = 1
		}
		stbl = append(stbl, pairs("ctts", version, t.shifts)...)
	}
	if !t.every {
		stbl = append(stbl, box("stss", u32s(0, uint32(len(t.keys))), u32s(t.keys...))...)
	}
	var groups []uint32
	for i, r := range t.runs {
		if n := len(groups); n == 0 || groups[n-2] != r.samples {
			groups = append(groups, uint32(i+1), r.samples, 1)
		}
	}
	stbl = append(stbl, box("stsc", u32s(0, uint32(len(groups)/3)), u32s(groups...))...)
	stbl = append(stbl, box("stsz", u32s(0, 0, uint32(len(t.sizes))), u32s(t.sizes...))...)
	name, offsets := "stco", []byte{}
	if wide {
		name = "co64"
	}
	for _, r := range t.runs {
		if wide {
			offsets = binary.BigEndian.AppendUint64(offsets, uint64(r.at+shift))
		} else {
			offsets = binary.BigEndian.AppendUint32(offsets, uint32(r.at+shift))
		}
	}
	stbl = append(stbl, box(name, u32s(0, uint32(len(t.runs))), offsets)...)
	return box("trak",
		box("tkhd", tkhd),
		box("edts", box("elst", u32s(0, count), edits)),
		box("mdia", box("mdhd", mdhd), box("hdlr", t.hdlr), box("minf", t.minf, box("stbl", stbl))),
	), uint64(total)
}

// Reader lit le MP4 comme un fichier ordinaire.
func (m *Movie) Reader() io.ReadSeekCloser { return &reader{m: m} }

type reader struct {
	m    *Movie
	at   int64
	file *os.File
	path string
}

func (r *reader) Seek(offset int64, whence int) (int64, error) {
	switch whence {
	case io.SeekCurrent:
		offset += r.at
	case io.SeekEnd:
		offset += r.m.Size
	}
	if offset < 0 {
		return 0, errors.New("position invalide")
	}
	r.at = offset
	return offset, nil
}

func (r *reader) Read(b []byte) (int, error) {
	if r.at >= r.m.Size {
		return 0, io.EOF
	}
	if r.at < int64(len(r.m.head)) {
		n := copy(b, r.m.head[r.at:])
		r.at += int64(n)
		return n, nil
	}
	i, found := slices.BinarySearchFunc(r.m.spans, r.at, func(s span, at int64) int { return cmp.Compare(s.at, at) })
	if !found {
		i--
	}
	for r.at >= r.m.spans[i].at+r.m.spans[i].size { // suite vide
		i++
	}
	s := r.m.spans[i]
	if r.path != s.path {
		_ = r.Close()
		f, err := os.Open(s.path)
		if err != nil {
			return 0, err
		}
		r.file, r.path = f, s.path
	}
	inside := r.at - s.at
	if left := s.size - inside; int64(len(b)) > left {
		b = b[:left]
	}
	n, err := r.file.ReadAt(b, s.from+inside)
	r.at += int64(n)
	if n > 0 {
		return n, nil
	}
	if err == io.EOF {
		err = io.ErrUnexpectedEOF // Steam a effacé ou coupé ce morceau entre-temps
	}
	return 0, err
}

func (r *reader) Close() error {
	if r.file == nil {
		return nil
	}
	err := r.file.Close()
	r.file, r.path = nil, ""
	return err
}
