// Package jobs exécute copies, déplacements et suppressions en arrière-plan,
// entre deux emplacements quelconques, même page web fermée.
package jobs

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"path"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"deckdrop/internal/pace"
	"deckdrop/internal/vfs"
)

const (
	parallelJobs = 2
	keepFinished = 50
	tries        = 3
	savePeriod   = 30 * time.Second
)

var ErrRequest = errors.New("demande invalide")

// ConflictError liste les noms déjà pris dans la destination.
type ConflictError struct{ Names []string }

func (e *ConflictError) Error() string { return "des éléments portent déjà ces noms" }

type Spec struct {
	Kind     string   `json:"kind"` // copy, move, sync, trash, delete, extract, compress
	Src      string   `json:"src"`
	Paths    []string `json:"paths"`
	Dst      string   `json:"dst"`
	Dir      string   `json:"dir"`
	Conflict string   `json:"conflict"`          // "", replace, rename ou skip
	Name     string   `json:"name,omitempty"`    // archive à créer
	Password Secret   `json:"password,omitzero"` // archive à extraire
	// Only réduit le travail à ces chemins, relatifs à l'archive ou au dossier de départ.
	// Il n'est pas renvoyé par l'API : la liste peut être très longue.
	Only []string `json:"only,omitempty"`
	// Base est le dossier de l'archive d'où vient la sélection : il n'est pas recréé.
	Base string `json:"base,omitempty"`
}

// Secret est lu dans une demande mais jamais réécrit : ni dans le journal, ni dans une
// réponse. Après un redémarrage, il faut le redonner.
type Secret string

func (Secret) IsZero() bool   { return true }
func (Secret) String() string { return "…" }

// Renamed est un élément déplacé, avec son nouveau chemin.
type Renamed struct {
	From string `json:"from"`
	To   string `json:"to"`
}

type State string

const (
	Queued    State = "queued"
	Running   State = "running"
	Done      State = "done"
	Partial   State = "partial" // terminé, avec des erreurs
	Failed    State = "failed"
	Cancelled State = "cancelled"
)

type Job struct {
	Spec
	ID        string    `json:"id"`
	State     State     `json:"state"`
	Files     int64     `json:"files"`
	FilesDone int64     `json:"files_done"`
	Bytes     int64     `json:"bytes"`
	BytesDone int64     `json:"bytes_done"`
	Skipped   int64     `json:"skipped"`
	Current   string    `json:"current"`
	Errors    []string  `json:"errors"`
	Created   time.Time `json:"created"`
	Started   time.Time `json:"started"`
	Finished  time.Time `json:"finished"`
	Paused    bool      `json:"paused"`
	Waiting   bool      `json:"waiting"`          // liaison coupée, serveur ou disque pas encore là
	Locked    bool      `json:"locked,omitempty"` // mot de passe d'archive absent ou incorrect
	Renamed   []Renamed `json:"renamed,omitempty"`
}

func (s State) over() bool { return s != Queued && s != Running }

type job struct {
	Job
	manager                        *Manager
	cancel                         context.CancelFunc
	files, filesDone, bytes, moved atomic.Int64
	skipped, troubles              atomic.Int64
	log                            *journal
	restored                       bool
	listed                         map[string][]vfs.Entry // dossiers déjà lus, voir room
	choose                         sync.Once
	chosen                         *selection // voir Only

	active atomic.Bool  // a sa place parmi les travaux qui avancent
	heard  atomic.Int64 // dernier octet reçu
	saving atomic.Bool

	// Protégés par le verrou du gestionnaire.
	ready   bool          // peut prendre une place
	changed chan struct{} // fermé quand active change
	release func()        // rend le droit de mettre le Deck en veille
	down    time.Time     // début de la coupure en cours
}

// Options relie la file aux emplacements. Open renvoie aussi le nombre de fichiers
// à traiter en même temps.
type Options struct {
	Open     func(source string) (vfs.FS, int, error)
	Trash    func(path string) error
	Awake    func() (release func())
	Finished func(Job)
	// Dir garde les copies en cours, pour les reprendre après un arrêt. Vide : jamais.
	Dir string
	// Forget est appelé quand les fichiers d'un travail ne serviront plus.
	Forget func(Spec)
	// Moved est appelé pour chaque élément entièrement déplacé.
	Moved func(src, from, dst, to string)
	// Pace limite le débit des copies qui passent par le réseau. Absent : aucune limite.
	Pace *pace.Limiter
	// Local indique une source qui ne passe pas par le réseau.
	Local func(source string) bool
}

type Manager struct {
	Options

	mu   sync.Mutex
	jobs []*job
}

func New(o Options) *Manager { return &Manager{Options: o} }

func (m *Manager) create(s Spec, id string) (*job, context.Context) {
	ctx, cancel := context.WithCancel(context.Background())
	return &job{
		Job:     Job{Spec: s, ID: id, State: Queued, Errors: []string{}, Created: time.Now()},
		manager: m, cancel: cancel, log: newJournal(), changed: make(chan struct{}),
	}, ctx
}

// Start vérifie la demande puis la met en file.
func (m *Manager) Start(ctx context.Context, s Spec) (Job, error) {
	if err := m.check(ctx, &s); err != nil {
		if m.Forget != nil {
			m.Forget(s)
		}
		return Job{}, err
	}
	j, run := m.create(s, strings.ToLower(rand.Text())[:12])
	// Une suppression interrompue n'est jamais reprise sans personne devant l'écran.
	if s.Kind != "trash" && s.Kind != "delete" {
		j.log.create(m.Dir, j.ID)
		j.log.add(line{Spec: &s, Created: j.Created})
	}
	m.mu.Lock()
	m.jobs = append(m.jobs, j)
	out := j.snapshot()
	m.mu.Unlock()
	go j.run(run)
	return out, nil
}

// Restore reprend les travaux interrompus par un arrêt de DeckDrop.
func (m *Manager) Restore(list []Saved) {
	for _, s := range list {
		j, run := m.create(s.Spec, s.id)
		j.log, j.Created, j.Paused, j.restored = s.log, s.created, s.paused, true
		if s.ended {
			go j.forget()
			continue
		}
		j.log.create(m.Dir, j.ID)
		m.mu.Lock()
		m.jobs = append(m.jobs, j)
		m.mu.Unlock()
		log.Printf("reprise de %s %s", j.Kind, j.Paths[0])
		go j.run(run)
	}
}

// schedule donne les places libres, dans l'ordre. Le verrou est détenu.
func (m *Manager) schedule() {
	free := parallelJobs
	for _, j := range m.jobs {
		if j.active.Load() {
			free--
		}
	}
	for _, j := range m.jobs {
		if free > 0 && j.ready && !j.Paused && !j.active.Load() {
			j.turn(true)
			free--
		}
	}
}

// turn donne ou reprend la place d'un travail. Le verrou est détenu.
func (j *job) turn(on bool) {
	if j.active.Swap(on) == on {
		return
	}
	if on {
		j.release = j.manager.Awake()
	} else {
		j.release()
	}
	close(j.changed)
	j.changed = make(chan struct{})
}

func (m *Manager) find(id string) *job {
	if i := slices.IndexFunc(m.jobs, func(j *job) bool { return j.ID == id }); i >= 0 {
		return m.jobs[i]
	}
	return nil
}

// Pause suspend ou relance un travail. Le fichier en cours reprendra au même endroit
// si l'emplacement le permet.
func (m *Manager) Pause(id string, paused bool) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	j := m.find(id)
	if j == nil || j.State.over() {
		return ErrRequest
	}
	if j.Paused != paused {
		j.Paused = paused
		j.log.add(line{Paused: &paused})
		if paused {
			j.turn(false)
		}
		m.schedule()
	}
	return nil
}

// Retry reprend un travail terminé avec des erreurs. Ce qui est déjà arrivé n'est ni
// recopié ni écrasé. password remplace celui d'une archive, s'il n'est pas vide.
func (m *Manager) Retry(id string, password Secret) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	j := m.find(id)
	if j == nil || !j.State.over() || len(j.Errors) == 0 {
		return ErrRequest
	}
	ctx, cancel := context.WithCancel(context.Background())
	j.cancel, j.State, j.Errors, j.down = cancel, Queued, []string{}, time.Time{}
	j.Started, j.Finished, j.Locked, j.Renamed = time.Time{}, time.Time{}, false, nil
	if password != "" {
		j.Password = password
	}
	for _, n := range []*atomic.Int64{&j.files, &j.filesDone, &j.bytes, &j.moved, &j.skipped} {
		n.Store(0)
	}
	again := false
	j.log.add(line{Paused: &again})
	go j.run(ctx)
	return nil
}

func (m *Manager) check(ctx context.Context, s *Spec) error {
	if len(s.Paths) == 0 || !slices.Contains([]string{"copy", "move", "sync", "trash", "delete", "extract", "compress"}, s.Kind) ||
		!slices.Contains([]string{"", "replace", "rename", "skip"}, s.Conflict) {
		return ErrRequest
	}
	if err := s.checkOnly(); err != nil {
		return err
	}
	for i, p := range s.Paths {
		clean, err := vfs.Clean(p)
		if err != nil {
			return err
		}
		if clean == "/" && s.Kind != "sync" { // on ne fait qu'y lire
			return vfs.ErrProtected
		}
		s.Paths[i] = clean
	}
	if (s.Kind == "trash" || s.Kind == "extract" || s.Kind == "compress") && s.Src != vfs.Deck {
		return vfs.ErrUnsupported
	}
	if s.Kind == "compress" {
		if s.Dst != vfs.Deck {
			return vfs.ErrUnsupported
		}
		if err := vfs.CheckName(s.Name); err != nil {
			return err
		}
		if _, ext := splitArchive(s.Name); ext == "" || s.Conflict == "skip" {
			return ErrRequest
		}
	}
	if s.Kind == "extract" {
		for _, p := range s.Paths {
			if !archiveName.MatchString(path.Base(p)) {
				return vfs.ErrUnsupported
			}
		}
	}
	src, _, err := m.Open(s.Src)
	if err != nil {
		return err
	}
	// Contrôle fait ici et pas seulement élément par élément : sinon un dossier
	// protégé resterait en place, mais vidé de son contenu.
	if d, ok := src.(interface {
		Locate(string) (string, error)
		Movable(string) (string, error)
	}); ok {
		check := d.Movable
		if s.Kind == "copy" || s.Kind == "sync" || s.Kind == "extract" || s.Kind == "compress" {
			check = d.Locate
		}
		for i, p := range s.Paths {
			if s.Paths[i], err = check(p); err != nil {
				return err
			}
		}
	}
	if s.Kind == "trash" || s.Kind == "delete" {
		return nil
	}
	dir, err := vfs.Clean(s.Dir)
	if err != nil {
		return err
	}
	s.Dir = dir
	dst, _, err := m.Open(s.Dst)
	if err != nil {
		return err
	}
	if s.Dst == vfs.Deck { // même dossier sous deux noms, à cause d'un lien symbolique
		if r, ok := dst.(interface{ ResolveDir(string) (string, error) }); ok {
			if s.Dir, err = r.ResolveDir(dir); err != nil {
				return err
			}
		}
	}
	if s.Kind == "extract" {
		return nil // toujours dans un nouveau dossier
	}
	if s.Kind == "compress" {
		target := path.Join(s.Dir, s.Name)
		if slices.Contains(s.Paths, target) {
			return fmt.Errorf("%w : l'archive se contiendrait elle-même", ErrRequest)
		}
		if _, err := dst.Stat(ctx, target); err == nil && s.Conflict == "" {
			return &ConflictError{[]string{s.Name}}
		}
		return nil
	}
	if s.Kind == "sync" {
		if s.Src == s.Dst && (vfs.Within(s.Dir, s.Paths[0]) || vfs.Within(s.Paths[0], s.Dir)) {
			return fmt.Errorf("%w : un dossier contient l'autre", ErrRequest)
		}
		return nil
	}
	names := []string{}
	for _, p := range s.Paths {
		if s.Src == s.Dst {
			if vfs.Within(s.Dir, p) {
				return fmt.Errorf("%w : impossible de placer un dossier dans lui-même", ErrRequest)
			}
			if path.Dir(p) == s.Dir {
				if s.Kind == "move" {
					return fmt.Errorf("%w : l'élément est déjà dans ce dossier", ErrRequest)
				}
				if s.Conflict == "" {
					s.Conflict = "rename" // copier sur place crée un double
				}
			}
		}
		if s.Conflict == "" {
			_, err := dst.Stat(ctx, path.Join(s.Dir, path.Base(p)))
			if err == nil {
				names = append(names, path.Base(p))
			} else if !errors.Is(err, fs.ErrNotExist) {
				return err
			}
		}
	}
	if len(names) > 0 {
		return &ConflictError{names}
	}
	return nil
}

func (m *Manager) List() []Job {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := []Job{}
	for _, j := range m.jobs {
		out = append(out, j.snapshot())
	}
	return out
}

// Cancel arrête un travail en cours, ou retire un travail terminé de la liste.
func (m *Manager) Cancel(id string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if j := m.find(id); j != nil {
		if j.State.over() {
			m.drop(j)
		} else {
			j.cancel()
		}
	}
}

// drop suppose le verrou détenu.
func (m *Manager) drop(j *job) {
	m.jobs = slices.DeleteFunc(m.jobs, func(x *job) bool { return x == j })
	go j.forget()
}

// forget efface ce qui aurait servi à reprendre ou à réessayer : journal, fichiers
// partiels et fichiers de passage.
func (j *job) forget() {
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	if left := j.log.partials(); len(left) > 0 {
		if dst, _, err := j.manager.Open(j.Dst); err == nil {
			for to, name := range left {
				_ = dst.DeleteFile(ctx, path.Join(path.Dir(to), vfs.PartialPrefix+name))
			}
		}
	}
	j.log.remove()
	if j.manager.Forget != nil {
		j.manager.Forget(j.Spec)
	}
}

func (j *job) snapshot() Job {
	out := j.Job
	out.Only, out.Base = nil, ""
	out.Errors, out.Renamed = slices.Clone(out.Errors), slices.Clone(out.Renamed)
	out.Files, out.FilesDone, out.Bytes, out.BytesDone, out.Skipped = j.files.Load(), j.filesDone.Load(), j.bytes.Load(), j.moved.Load(), j.skipped.Load()
	if !out.State.over() {
		if out.State == Running && !j.active.Load() {
			out.State = Queued
		}
		quiet := time.Since(time.Unix(0, j.heard.Load())) > 2*time.Second
		out.Waiting = !out.Paused && ((j.restored && !j.ready) || (!j.down.IsZero() && quiet))
	}
	return out
}

func (j *job) set(change func()) {
	j.manager.mu.Lock()
	change()
	j.manager.mu.Unlock()
}

func (j *job) failed(p string, err error) {
	log.Printf("%s %s : %v", j.Kind, p, err)
	j.troubles.Add(1)
	j.set(func() {
		j.Locked = j.Locked || errors.Is(err, errEncrypted) || errors.Is(err, errPassword)
		if len(j.Errors) < 50 {
			j.Errors = append(j.Errors, path.Base(p)+" : "+Explain(err))
		}
	})
}

// full reconnaît un disque plein ou un quota atteint.
func full(err error) bool { return errors.Is(err, syscall.ENOSPC) || errors.Is(err, syscall.EDQUOT) }

// Explain donne un message lisible pour les erreurs courantes.
func Explain(err error) string {
	switch {
	case errors.Is(err, fs.ErrPermission):
		return "accès refusé"
	case errors.Is(err, fs.ErrNotExist):
		return "introuvable"
	case errors.Is(err, fs.ErrExist):
		return "existe déjà"
	case full(err):
		return "espace libre insuffisant"
	case errors.Is(err, vfs.ErrLost):
		return vfs.ErrLost.Error()
	case errors.Is(err, io.ErrUnexpectedEOF):
		return "transfert incomplet"
	}
	return err.Error()
}

func (j *job) run(ctx context.Context) {
	m := j.manager
	defer j.cancel()
	err := ctx.Err()
	if j.restored {
		err = j.await(ctx)
	}
	if err == nil {
		j.set(func() { j.ready = true; m.schedule() })
		err = j.gate(ctx)
	}
	if err == nil {
		j.set(func() { j.State, j.Started = Running, time.Now() })
		if err := j.work(ctx); err != nil && ctx.Err() == nil {
			j.failed(j.Paths[0], err)
		}
	}
	m.mu.Lock()
	j.turn(false)
	j.ready, j.restored, j.Paused = false, false, false
	m.schedule()
	j.Finished, j.Current = time.Now(), ""
	switch {
	case ctx.Err() != nil:
		j.State = Cancelled
	case len(j.Errors) == 0:
		j.State, j.Password = Done, ""
	case j.filesDone.Load() > 0:
		j.State = Partial
	default:
		j.State = Failed
	}
	out := j.snapshot()
	for len(m.jobs) > keepFinished {
		i := slices.IndexFunc(m.jobs, func(x *job) bool { return x != j && x.State.over() })
		if i < 0 {
			break
		}
		m.drop(m.jobs[i])
	}
	m.mu.Unlock()
	if len(out.Errors) == 0 || out.State == Cancelled {
		j.forget()
	} else { // gardé le temps de pouvoir réessayer
		j.log.add(line{Ended: true})
	}
	if m.Finished != nil {
		m.Finished(out)
	}
}

// await retient un travail retrouvé au démarrage tant que ses emplacements manquent :
// carte pas encore montée, réseau absent, ou serveur gardé par un navigateur.
func (j *job) await(ctx context.Context) error {
	there := func(source, dir string) bool {
		f, _, err := j.manager.Open(source)
		if err != nil {
			return false
		}
		_, err = f.Stat(ctx, dir)
		return err == nil || (source != vfs.Deck && errors.Is(err, fs.ErrNotExist))
	}
	for wait := time.Second; ; wait = min(2*wait, 15*time.Second) {
		if there(j.Src, path.Dir(j.Paths[0])) && there(j.Dst, j.Dir) {
			return nil
		}
		select {
		case <-time.After(wait):
		case <-ctx.Done():
			return ctx.Err()
		}
	}
}

func (j *job) work(ctx context.Context) error {
	if j.Kind == "trash" {
		j.files.Store(int64(len(j.Paths)))
		for _, p := range j.Paths {
			if err := j.gate(ctx); err != nil {
				return err
			}
			if !j.log.item(p).over {
				if err := j.manager.Trash(p); err != nil {
					j.failed(p, err)
					continue
				}
				j.log.add(line{Item: p, Over: true})
			}
			j.filesDone.Add(1)
		}
		return nil
	}
	src, a, err := j.manager.Open(j.Src)
	if err != nil {
		return err
	}
	if j.Kind == "delete" {
		for _, p := range j.Paths {
			if i := j.log.item(p); i.over {
				j.files.Add(i.files)
				j.filesDone.Add(i.files)
				continue
			}
			before := j.filesDone.Load()
			if err := j.remove(ctx, src, p); err != nil {
				j.failed(p, err)
				continue
			}
			j.log.add(line{Item: p, Over: true, Files: j.filesDone.Load() - before})
		}
		return nil
	}
	dst, b, err := j.manager.Open(j.Dst)
	if err != nil {
		return err
	}
	if j.Kind == "compress" {
		return j.compress(ctx, src, dst)
	}
	if j.Kind != "extract" {
		if err := j.room(ctx, src, dst); err != nil {
			return err
		}
	}
	workers := max(a, b)
	if a > 1 && b > 1 {
		workers = min(a, b)
	}
	for _, p := range j.Paths {
		if err := j.gate(ctx); err != nil {
			return err
		}
		if i := j.log.item(p); i.over {
			j.files.Add(i.files)
			j.filesDone.Add(i.files)
			j.bytes.Add(i.bytes)
			j.moved.Add(i.bytes)
			continue
		}
		files, bytes := j.filesDone.Load(), j.moved.Load()
		var clean bool
		if j.Kind == "extract" {
			clean, err = j.extract(ctx, src, dst, p)
		} else {
			clean, err = j.transfer(ctx, src, dst, p, workers)
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if err != nil {
			j.failed(p, err)
			continue
		}
		if clean {
			if err := j.guarantee(dst); err != nil {
				return err
			}
			if to := j.log.item(p).target; j.Kind == "move" && to != "" {
				j.set(func() { j.Renamed = append(j.Renamed, Renamed{p, to}) })
				if j.manager.Moved != nil {
					j.manager.Moved(j.Src, p, j.Dst, to)
				}
			}
			j.log.add(line{Item: p, Over: true, Files: j.filesDone.Load() - files, Bytes: j.moved.Load() - bytes})
		}
	}
	return flush(dst, j.Dir)
}

// guarantee attend l'écriture réelle de ce qui est arrivé, puis le note.
func (j *job) guarantee(dst vfs.FS) error {
	n, _ := j.log.finished()
	if n == 0 {
		return nil
	}
	if err := flush(dst, j.Dir); err != nil {
		return err
	}
	j.log.add(line{Sync: n})
	return nil
}

// landed note un fichier arrivé. Les copies longues sont garanties au fil de l'eau.
func (j *job) landed(dst vfs.FS, to string) {
	j.log.add(line{Done: to})
	j.alive()
	if _, waiting := j.log.finished(); waiting > savePeriod && j.saving.CompareAndSwap(false, true) {
		if err := j.guarantee(dst); err != nil {
			log.Printf("écriture : %v", err)
		}
		j.saving.Store(false)
	}
}

// flush attend l'écriture réelle quand la destination est le disque du Deck.
func flush(dst vfs.FS, dir string) error {
	if f, ok := dst.(interface{ Flush(string) error }); ok {
		return f.Flush(dir)
	}
	return nil
}

func (j *job) remove(ctx context.Context, f vfs.FS, p string) error {
	if err := j.gate(ctx); err != nil {
		return err
	}
	e, err := j.stat(ctx, f, p)
	if err != nil {
		return err
	}
	if !e.Dir || e.Link { // un lien est supprimé, jamais suivi
		j.files.Add(1)
		j.set(func() { j.Current = e.Name })
		if err := f.DeleteFile(ctx, p); err != nil {
			return err
		}
		j.filesDone.Add(1)
		return nil
	}
	children, err := f.List(ctx, p)
	if err != nil {
		return err
	}
	for _, c := range children {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := j.remove(ctx, f, c.Path); err != nil {
			return fmt.Errorf("%s : %w", c.Name, err)
		}
	}
	return f.Rmdir(ctx, p)
}

type task struct {
	from vfs.Entry
	to   string
}

// transfer copie ou déplace un élément et tout ce qu'il contient. clean est faux si
// quelque chose reste à réessayer.
func (j *job) transfer(ctx context.Context, src, dst vfs.FS, p string, workers int) (clean bool, err error) {
	target := j.log.item(p).target // déjà choisie par un essai précédent
	root, err := vfs.Entry{Name: path.Base(p), Path: p, Dir: true}, error(nil)
	if j.Kind == "sync" {
		target = j.Dir // le contenu va dans ce dossier, pas dans un sous-dossier
	} else {
		root, err = j.stat(ctx, src, p)
	}
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) && j.Kind == "move" && target != "" {
			if _, err := j.stat(ctx, dst, target); err == nil {
				return true, nil // déplacé juste avant l'arrêt
			}
		}
		return false, err
	}
	chosen := target != ""
	if !chosen {
		target = path.Join(j.Dir, root.Name)
	}
	existing, err := j.stat(ctx, dst, target)
	exists := err == nil
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return false, err
	}
	if exists && !chosen {
		merge := existing.Dir && root.Dir && !existing.Link && !root.Link
		switch {
		case j.Conflict == "rename":
			if err := j.insist(ctx, func() (err error) { target, err = free(ctx, dst, target, root.Dir); return err }); err != nil {
				return false, err
			}
			exists = false
		case j.Conflict == "skip" && !merge:
			j.skipped.Add(1)
			return true, nil
		case !merge && existing.Dir != root.Dir:
			return false, errors.New("un dossier et un fichier portent le même nom")
		}
	}
	j.log.add(line{Item: p, Target: target})

	if j.Kind == "move" && !exists && j.Src == j.Dst {
		err := src.Rename(ctx, p, target)
		if err == nil {
			j.files.Add(1)
			j.filesDone.Add(1)
			return true, nil
		}
		// Autre volume, ou renommage impossible : copier puis supprimer. Les refus
		// explicites ne doivent pas être contournés.
		for _, final := range []error{vfs.ErrProtected, vfs.ErrReserved, vfs.ErrName, fs.ErrExist, fs.ErrPermission, context.Canceled} {
			if errors.Is(err, final) {
				return false, err
			}
		}
		if errors.Is(err, vfs.ErrLost) { // la réponse s'est peut-être perdue après coup
			if _, err := j.stat(ctx, src, p); errors.Is(err, fs.ErrNotExist) {
				if _, err := j.stat(ctx, dst, target); err == nil {
					j.files.Add(1)
					j.filesDone.Add(1)
					return true, nil
				}
			}
		}
	}

	// Inventaire d'abord, pour une progression juste.
	var tasks []task
	var dirs []task
	var problems atomic.Int64
	var walk func(e vfs.Entry, to string) error
	walk = func(e vfs.Entry, to string) error {
		if err := j.gate(ctx); err != nil {
			return err
		}
		if !e.Dir || e.Link {
			j.files.Add(1)
			if !e.Link {
				j.bytes.Add(e.Size)
			}
			tasks = append(tasks, task{e, to})
			return nil
		}
		dirs = append(dirs, task{e, to})
		children, err := j.list(ctx, src, e.Path)
		if err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			problems.Add(1)
			j.failed(e.Path, err)
			return nil
		}
		for _, c := range children {
			if !j.wants(p, c) {
				continue
			}
			if err := walk(c, path.Join(to, c.Name)); err != nil {
				return err
			}
		}
		return nil
	}
	if err := walk(root, target); err != nil {
		return false, err
	}
	if j.Kind == "sync" {
		dirs = dirs[1:] // le dossier d'arrivée existe déjà
	}
	for _, d := range dirs {
		err := j.insist(ctx, func() error { return dst.Mkdir(ctx, d.to) })
		if err != nil && !errors.Is(err, fs.ErrExist) {
			return false, err
		}
	}

	queue := make(chan task)
	var arrived []string // originaux à effacer une fois les copies écrites pour de bon
	var lock sync.Mutex
	var wg sync.WaitGroup
	for range workers {
		wg.Go(func() {
			for t := range queue {
				kept, err := j.file(ctx, src, dst, t)
				if err == nil && j.Kind == "move" && !kept {
					lock.Lock()
					arrived = append(arrived, t.from.Path)
					lock.Unlock()
				}
				if kept && j.Kind == "move" {
					problems.Add(1)
				}
				if err != nil {
					problems.Add(1)
					if ctx.Err() == nil {
						j.failed(t.from.Path, err)
					}
					continue
				}
				j.filesDone.Add(1)
			}
		})
	}
feed:
	for _, t := range tasks {
		select {
		case queue <- t:
		case <-ctx.Done():
			break feed
		}
	}
	close(queue)
	wg.Wait()
	if len(arrived) > 0 {
		if err := j.guarantee(dst); err != nil {
			return false, err
		}
		// Même annulé, le travail efface ce qui est arrivé : aucun fichier n'est en double.
		last := context.WithoutCancel(ctx)
		for _, p := range arrived {
			err := src.DeleteFile(last, p)
			if errors.Is(err, vfs.ErrLost) && ctx.Err() == nil {
				err = j.insist(ctx, func() error { return src.DeleteFile(ctx, p) })
				if errors.Is(err, fs.ErrNotExist) {
					err = nil // effacé avant la coupure
				}
			}
			if err != nil {
				problems.Add(1)
				j.failed(p, err)
			}
		}
	}
	if err := ctx.Err(); err != nil {
		return false, err
	}
	if j.Kind == "move" && problems.Load() == 0 {
		for _, d := range slices.Backward(dirs) {
			err := j.insist(ctx, func() error { return src.Rmdir(ctx, d.from.Path) })
			if err != nil && !errors.Is(err, fs.ErrNotExist) {
				return false, err
			}
		}
	}
	return problems.Load() == 0, nil
}

var errDoubt = errors.New("différent de l'original après une interruption, à vérifier")

type verdict int

const (
	write verdict = iota
	overwrite
	landed
	taken // un autre fichier occupe la place : il reste intact
)

// judge décide quoi faire d'un fichier d'arrivée déjà présent. Un fichier posé par ce
// travail juste avant une interruption est reconnu ; un autre n'est jamais écrasé.
func (j *job) judge(ctx context.Context, dst vfs.FS, to string, size int64, modified time.Time, again bool) (verdict, error) {
	old, err := j.stat(ctx, dst, to)
	if errors.Is(err, fs.ErrNotExist) {
		return write, nil
	}
	if err != nil {
		return taken, err
	}
	mine, safe := j.log.known(to)
	if mine && !old.Dir && (size < 0 || old.Size == size || old.Link) {
		// Entre deux essais rapprochés, la taille suffit : tous les serveurs ne gardent
		// pas la date d'origine.
		if safe || again || old.Link || old.Modified.Sub(modified).Abs() <= 2*time.Second {
			return landed, nil
		}
	}
	switch {
	case old.Dir:
		return taken, nil
	case j.Conflict == "replace" || (mine && old.Size == 0):
		return overwrite, nil
	case mine:
		return taken, errDoubt
	}
	return taken, nil
}

// file copie un fichier. kept signale une source laissée en place volontairement.
func (j *job) file(ctx context.Context, src, dst vfs.FS, t task) (kept bool, err error) {
	if err := j.gate(ctx); err != nil {
		return false, err
	}
	j.set(func() { j.Current = t.from.Name })
	for i := 1; ; i++ {
		verdict, err := j.judge(ctx, dst, t.to, t.from.Size, t.from.Modified, i > 1)
		if err != nil {
			return false, err
		}
		switch verdict {
		case landed:
			j.moved.Add(t.from.Size)
			j.landed(dst, t.to)
			return false, nil
		case taken:
			j.skipped.Add(1)
			j.moved.Add(t.from.Size)
			return true, nil
		}
		if t.from.Link {
			a, ok := src.(vfs.Linker)
			b, ok2 := dst.(vfs.Linker)
			if !ok || !ok2 || verdict == overwrite {
				j.skipped.Add(1) // un serveur distant ne sait pas représenter un lien
				return true, nil
			}
			to, err := a.Readlink(t.from.Path)
			if err != nil {
				return false, err
			}
			j.log.add(line{Begin: t.to})
			if err := b.Symlink(to, t.to); err != nil {
				return false, err
			}
			j.landed(dst, t.to)
			return false, nil
		}

		s := &source{ctx: ctx, j: j, fs: src, from: t.from, to: t.to}
		j.log.add(line{Begin: t.to, Partial: s.Partial()})
		err = dst.Create(ctx, t.to, s, t.from.Size, t.from.Modified, verdict == overwrite)
		s.close()
		if err == nil {
			if a, ok := src.(interface{ Executable(from, to string) }); ok && j.Src == j.Dst {
				a.Executable(t.from.Path, t.to)
			}
			j.landed(dst, t.to)
			return false, nil
		}
		j.moved.Add(-s.at)
		if ctx.Err() != nil {
			return false, ctx.Err()
		}
		if errors.Is(err, vfs.ErrLost) && s.fatal == nil {
			if i < tries {
				j.alive() // un gros fichier repris de zéro peut durer plus que la patience
			}
			if err := j.hold(ctx, err); err != nil {
				return false, err
			}
			continue
		}
		for _, final := range []error{vfs.ErrLost, errModified, fs.ErrExist, fs.ErrPermission, fs.ErrNotExist, vfs.ErrName} {
			if errors.Is(err, final) {
				return false, err
			}
		}
		if i >= tries || full(err) {
			return false, err
		}
		select {
		case <-time.After(time.Duration(i) * 2 * time.Second):
		case <-ctx.Done():
			return false, ctx.Err()
		}
	}
}

func free(ctx context.Context, f vfs.FS, target string, dir bool) (string, error) {
	for i := 1; i < 1000; i++ {
		candidate := path.Join(path.Dir(target), vfs.Numbered(path.Base(target), i, dir))
		if _, err := f.Stat(ctx, candidate); errors.Is(err, fs.ErrNotExist) {
			return candidate, nil
		} else if err != nil {
			return "", err
		}
	}
	return "", fs.ErrExist
}

// slow retient un travail qui passe par le réseau quand un débit maximal est choisi.
func (j *job) slow(ctx context.Context, n int) error {
	if !j.network() {
		return nil
	}
	return j.manager.Pace.Wait(ctx, n)
}

// slice raccourcit une lecture limitée : de petits pas donnent un débit régulier.
func (j *job) slice(b []byte) []byte {
	if len(b) > pace.Piece && j.network() && j.manager.Pace.Rate() > 0 {
		return b[:pace.Piece]
	}
	return b
}

func (j *job) network() bool {
	o := j.manager.Options
	return o.Pace != nil && o.Local != nil && !(o.Local(j.Src) && o.Local(j.Dst))
}

// counter suit l'extraction d'un fichier, et l'interrompt à l'annulation ou en pause.
type counter struct {
	ctx  context.Context
	j    *job
	r    io.Reader
	name string
	sent int64
}

func (c *counter) Partial() string { return c.name }

func (c *counter) Read(b []byte) (int, error) {
	if err := c.j.gate(c.ctx); err != nil {
		return 0, err
	}
	n, err := c.r.Read(c.j.slice(b))
	c.j.moved.Add(int64(n))
	c.sent += int64(n)
	if wait := c.j.slow(c.ctx, n); err == nil {
		err = wait
	}
	return n, err
}
