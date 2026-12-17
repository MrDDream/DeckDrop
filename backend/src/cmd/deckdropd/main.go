// deckdropd est le serveur de fichiers de DeckDrop, piloté par le plugin Decky.
package main

import (
	"bytes"
	"crypto/tls"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"deckdrop/internal/auth"
	"deckdrop/internal/config"
	"deckdrop/internal/control"
	"deckdrop/internal/diag"
	"deckdrop/internal/favorites"
	"deckdrop/internal/files"
	"deckdrop/internal/games"
	"deckdrop/internal/history"
	"deckdrop/internal/httpapi"
	"deckdrop/internal/inhibit"
	"deckdrop/internal/jobs"
	"deckdrop/internal/netinfo"
	"deckdrop/internal/pace"
	"deckdrop/internal/prefs"
	"deckdrop/internal/remote"
	"deckdrop/internal/running"
	"deckdrop/internal/saves"
	"deckdrop/internal/script"
	"deckdrop/internal/secure"
	"deckdrop/internal/steam"
	"deckdrop/internal/system"
	"deckdrop/internal/trash"
	"deckdrop/internal/update"
	"deckdrop/internal/upload"
	"deckdrop/internal/usage"
	"deckdrop/internal/webui"
)

var version = "dev"

type app struct {
	resume  func() // reprend les transferts interrompus, une seule fois
	store   *config.Store
	auth    *auth.Auth
	inhibit *inhibit.Inhibitor
	handler http.Handler
	cert    tls.Certificate
	remotes *remote.Store
	updates *update.Checker
	jobs    *jobs.Manager
	scripts *script.Runner
	steam   *steam.Client

	mu     sync.Mutex
	server *http.Server
	err    string
}

func main() {
	settings := flag.String("settings", "", "dossier privé des réglages")
	home := flag.String("home", os.Getenv("HOME"), "dossier personnel à présenter")
	flag.Parse()
	log.SetFlags(0) // le plugin ajoute déjà la date
	if err := run(*settings, *home); err != nil {
		log.Fatal(err)
	}
}

func run(settings, home string) error {
	if settings == "" {
		return errors.New("option -settings obligatoire")
	}
	store, err := config.Open(settings)
	if err != nil {
		return err
	}
	boot, _ := os.ReadFile("/proc/sys/kernel/random/boot_id")
	if err := store.Booted(strings.TrimSpace(string(boot))); err != nil {
		return err
	}
	authentication, err := auth.New(store)
	if err != nil {
		return err
	}
	disk, err := files.New(home, settings)
	if err != nil {
		return err
	}
	recent := &diag.Log{}
	log.SetOutput(io.MultiWriter(os.Stderr, recent))
	conn := control.New(os.Stdout)
	a := &app{store: store, auth: authentication, inhibit: inhibit.New(), updates: update.New(version)}
	defer a.inhibit.Close()
	if a.cert, err = secure.Certificate(settings, netinfo.Hostname()); err != nil {
		return err
	}
	remotes, err := remote.Open(settings)
	if err != nil {
		return err
	}
	a.remotes = remotes
	preferences, err := prefs.Open(settings)
	if err != nil {
		return err
	}
	past := history.Open(settings)
	starred, err := favorites.Open(settings)
	if err != nil {
		return err
	}
	spool := filepath.Join(settings, "envois")
	ongoing := filepath.Join(settings, "transferts")
	interrupted := jobs.Load(ongoing)
	if err := httpapi.PrepareSpool(spool, interrupted); err != nil {
		return err
	}
	library := games.New(disk)
	bin := trash.New(disk)
	info := system.New(disk, library)
	expire := func() {
		if days := store.Get().TrashDays; days > 0 {
			if n := bin.Expire(time.Duration(days) * 24 * time.Hour); n > 0 {
				log.Printf("corbeille : %d élément(s) de plus de %d jours supprimé(s)", n, days)
				info.Invalidate()
			}
		}
	}
	go func() {
		for wait := time.Minute; ; wait = time.Hour { // le Deck reste rarement allumé longtemps
			time.Sleep(wait)
			expire()
		}
	}()
	a.scripts, a.steam = script.New(disk.Home, a.inhibit.Hold), steam.New(conn.Emit)
	defer a.scripts.StopAll()
	playing := running.New("/proc")
	kept, err := saves.Open(settings, disk, playing.Has)
	if err != nil {
		return err
	}
	limiter := &pace.Limiter{Rate: func() int64 {
		d := store.Get()
		if d.Speed == 0 || (d.SpeedGame && !playing.Any()) {
			return 0
		}
		return int64(d.Speed) * 1e6
	}}
	api := &httpapi.API{
		Running: playing, Saves: kept, Pace: limiter,
		Speed: func() (int, bool) { d := store.Get(); return d.Speed, d.SpeedGame },
		SetSpeed: func(limit int, game bool) error {
			return store.Update(func(d *config.Data) { d.Speed, d.SpeedGame = limit, game })
		},
		Scripts: a.scripts, Steam: a.steam,
		ScriptsOn: func() bool { return store.Get().Scripts },
		Auth:      authentication, Files: disk, Uploads: upload.New(disk), Inhibit: a.inhibit,
		Remotes: remotes, Trash: bin, Favorites: starred, Prefs: preferences, History: past, Games: library, System: info, Spool: spool,
		Web: webui.Files(), Version: version, Hostname: netinfo.Hostname(),
		Usage: usage.New(disk, library), Log: recent,
		InBrowser: func() bool { return store.Get().InBrowser },
		TrashAge:  func() int { return store.Get().TrashDays },
		SetTrashAge: func(days int) error {
			if err := store.Update(func(d *config.Data) { d.TrashDays = days }); err != nil {
				return err
			}
			expire()
			return nil
		},
		Uploaded: func(path string, size int64) {
			conn.Emit("uploaded", map[string]any{"path": path, "size": size})
		},
	}
	api.Jobs = jobs.New(jobs.Options{
		Open: api.OpenAny, Trash: bin.Put, Awake: a.inhibit.Hold, Dir: ongoing, Forget: api.ForgetJob, Moved: api.Moved,
		Pace: limiter, Local: httpapi.Local,
		Finished: func(j jobs.Job) {
			info.Invalidate()
			library.Invalidate()
			if j.Src != httpapi.SpoolSource { // suite d'un envoi, déjà noté par la page
				if err := past.Add(entry(j)); err != nil {
					log.Printf("historique : %v", err)
				}
			}
			conn.Emit("job", map[string]any{"kind": j.Kind, "state": j.State, "files": j.FilesDone, "errors": len(j.Errors)})
		},
	})
	a.jobs = api.Jobs
	a.handler = api.Handler()
	// Les transferts interrompus attendent que DeckDrop soit allumé.
	a.resume = sync.OnceFunc(func() { api.Jobs.Restore(interrupted) })

	if store.Get().Enabled {
		a.start()
	}
	defer a.stop()
	a.register(conn)
	conn.Emit("ready", a.status())
	return conn.Serve(os.Stdin)
}

func (a *app) register(c *control.Conn) {
	// Chaque commande renvoie l'état complet, pour que le panneau soit toujours à jour.
	command := func(name string, do func(json.RawMessage) error) {
		c.Handle(name, func(p json.RawMessage) (any, error) {
			if err := do(p); err != nil {
				return nil, err
			}
			return a.status(), nil
		})
	}
	command("status", func(json.RawMessage) error { return nil })
	command("set_enabled", func(p json.RawMessage) error {
		var v struct{ Enabled bool }
		if err := json.Unmarshal(p, &v); err != nil {
			return err
		}
		if err := a.store.Update(func(d *config.Data) { d.Enabled = v.Enabled }); err != nil {
			return err
		}
		a.stop()
		if v.Enabled {
			a.start()
		}
		return nil
	})
	command("set_port", func(p json.RawMessage) error {
		var v struct{ Port int }
		if err := json.Unmarshal(p, &v); err != nil {
			return err
		}
		if v.Port < 1024 || v.Port > 65535 {
			return errors.New("le port doit être compris entre 1024 et 65535")
		}
		if err := a.store.Update(func(d *config.Data) { d.Port = v.Port }); err != nil {
			return err
		}
		if a.store.Get().Enabled {
			a.stop()
			a.start()
		}
		return nil
	})
	command("generate_code", func(json.RawMessage) error { _, err := a.auth.Generate(); return err })
	command("set_password", func(p json.RawMessage) error {
		var v struct{ Password string }
		if err := json.Unmarshal(p, &v); err != nil {
			return err
		}
		return a.auth.SetPassword(v.Password)
	})
	command("disable_auth", func(json.RawMessage) error {
		a.scripts.StopAll() // ils exigent un mot de passe
		return a.auth.Disable()
	})
	command("set_scripts", func(p json.RawMessage) error {
		var v struct{ Scripts bool }
		if err := json.Unmarshal(p, &v); err != nil {
			return err
		}
		if v.Scripts && !a.auth.Enabled() {
			return errors.New("active d'abord le mot de passe de DeckDrop")
		}
		if !v.Scripts {
			a.scripts.StopAll()
		}
		return a.store.Update(func(d *config.Data) { d.Scripts = v.Scripts })
	})
	// Réponse du client Steam à un événement « steam ».
	c.Handle("steam_result", func(p json.RawMessage) (any, error) {
		var v struct {
			ID, Error string
			Result    json.RawMessage
		}
		if err := json.Unmarshal(p, &v); err != nil {
			return nil, err
		}
		a.steam.Answer(v.ID, v.Result, v.Error)
		return true, nil
	})
	command("logout_all", func(json.RawMessage) error { return a.auth.LogoutAll() })
	command("set_storage", func(p json.RawMessage) error {
		var v struct {
			InBrowser bool `json:"in_browser"`
		}
		if err := json.Unmarshal(p, &v); err != nil {
			return err
		}
		if err := a.store.Update(func(d *config.Data) { d.InBrowser = v.InBrowser }); err != nil {
			return err
		}
		if !v.InBrowser {
			a.remotes.ForgetVisitors()
		}
		return nil
	})
	command("set_autostart", func(p json.RawMessage) error {
		var v struct{ Autostart bool }
		if err := json.Unmarshal(p, &v); err != nil {
			return err
		}
		return a.store.Update(func(d *config.Data) { d.Autostart = v.Autostart })
	})
	command("test_awake", func(json.RawMessage) error { a.inhibit.Test(); return nil })
	c.Handle("transfers", func(json.RawMessage) (any, error) { return a.transfers(), nil })
	c.Handle("transfer", func(p json.RawMessage) (any, error) {
		var v struct{ ID, Action string }
		if err := json.Unmarshal(p, &v); err != nil {
			return nil, err
		}
		var err error
		switch v.Action {
		case "pause", "resume":
			err = a.jobs.Pause(v.ID, v.Action == "pause")
		case "cancel":
			a.jobs.Cancel(v.ID)
		default:
			err = jobs.ErrRequest
		}
		if errors.Is(err, jobs.ErrRequest) {
			err = nil // déjà fini : la nouvelle liste le montre
		}
		return a.transfers(), err
	})
	c.Handle("link", func(json.RawMessage) (any, error) { return a.link() })
}

// transfer est un travail en cours, tel que le panneau du Deck le montre.
type transfer struct {
	ID        string `json:"id"`
	Kind      string `json:"kind"`
	Name      string `json:"name"`
	Count     int    `json:"count"`
	State     string `json:"state"`
	Paused    bool   `json:"paused"`
	Waiting   bool   `json:"waiting"`
	Pausable  bool   `json:"pausable"`
	Files     int64  `json:"files"`
	FilesDone int64  `json:"files_done"`
	Bytes     int64  `json:"bytes"`
	BytesDone int64  `json:"bytes_done"`
}

func (a *app) transfers() []transfer {
	out := []transfer{}
	for _, j := range a.jobs.List() {
		if j.State != jobs.Queued && j.State != jobs.Running {
			continue
		}
		out = append(out, transfer{
			ID: j.ID, Kind: j.Kind, Name: title(j), Count: len(j.Paths), State: string(j.State), Paused: j.Paused, Waiting: j.Waiting,
			Pausable: j.Kind != "trash" && j.Kind != "delete", Files: j.Files, FilesDone: j.FilesDone, Bytes: j.Bytes, BytesDone: j.BytesDone,
		})
	}
	return out
}

// title est le nom à montrer : l'archive créée, sinon le premier élément.
func title(j jobs.Job) string {
	if j.Name != "" {
		return j.Name
	}
	return filepath.Base(j.Paths[0])
}

// entry résume un travail terminé pour l'historique.
func entry(j jobs.Job) history.Entry {
	e := history.Entry{
		Kind: j.Kind, Name: title(j), Count: len(j.Paths), Src: j.Src, Dst: j.Dst, Dir: j.Dir,
		State: string(j.State), Files: j.FilesDone, Bytes: j.BytesDone, Errors: j.Errors,
	}
	if !j.Started.IsZero() {
		e.Millis = j.Finished.Sub(j.Started).Milliseconds()
	}
	return e
}

// link renvoie l'adresse du QR code, avec un jeton à usage unique si nécessaire.
func (a *app) link() (any, error) {
	addresses := netinfo.Addresses()
	if len(addresses) == 0 {
		return nil, errors.New("le Deck n'est connecté à aucun réseau local")
	}
	url := fmt.Sprintf("http://%s:%d/", addresses[0], a.store.Get().Port)
	if a.auth.Enabled() {
		// Après le #, le jeton n'est jamais envoyé dans l'adresse ni journalisé.
		url += "#connexion=" + a.auth.NewToken()
	}
	return map[string]string{"url": url}, nil
}

func (a *app) status() map[string]any {
	d := a.store.Get()
	a.mu.Lock()
	running, problem := a.server != nil, a.err
	a.mu.Unlock()
	urls := []string{}
	for _, ip := range netinfo.Addresses() {
		urls = append(urls, fmt.Sprintf("http://%s:%d", ip, d.Port))
	}
	state, detail := a.inhibit.Status()
	return map[string]any{
		"version": version, "enabled": d.Enabled, "running": running, "error": problem,
		"port": d.Port, "urls": urls, "local_name": fmt.Sprintf("http://%s.local:%d", netinfo.Hostname(), d.Port),
		"auth": d.AuthEnabled, "code": a.auth.Code(), "sessions": len(d.Sessions),
		"autostart": d.Autostart, "in_browser": d.InBrowser, "scripts": d.Scripts, "update": a.updates.Available(),
		"awake": state, "awake_detail": detail,
	}
}

func (a *app) start() {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.server != nil {
		return
	}
	port := a.store.Get().Port
	// IPv4 seulement : en IPv6, les appareils du réseau local ont souvent une adresse
	// publique, impossible à distinguer d'un client extérieur.
	listener, err := net.Listen("tcp4", fmt.Sprintf(":%d", port))
	if err != nil {
		a.err = fmt.Sprintf("port %d indisponible", port)
		log.Printf("%s : %v", a.err, err)
		return
	}
	a.err = ""
	server := &http.Server{Handler: a.handler, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 2 * time.Minute, MaxHeaderBytes: 512 << 10,
		// Chaque refus du certificat par un navigateur remplirait sinon le journal.
		ErrorLog: log.New(quiet{}, "", 0)}
	a.server = server
	go func() {
		if err := server.Serve(secure.Listen(listener, a.cert)); !errors.Is(err, http.ErrServerClosed) {
			log.Printf("serveur arrêté : %v", err)
			a.mu.Lock()
			if a.server == server {
				a.server, a.err = nil, "le serveur s'est arrêté"
			}
			a.mu.Unlock()
		}
	}()
	log.Printf("à l'écoute sur le port %d", port)
	a.resume()
}

func (a *app) stop() {
	a.mu.Lock()
	server := a.server
	a.server, a.err = nil, ""
	a.mu.Unlock()
	if server != nil {
		server.Close()
	}
}

// quiet écarte les échecs de négociation TLS et garde les autres messages.
type quiet struct{}

func (quiet) Write(b []byte) (int, error) {
	if !bytes.Contains(b, []byte("TLS handshake error")) {
		log.Print(string(b))
	}
	return len(b), nil
}
