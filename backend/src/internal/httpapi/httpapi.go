// Package httpapi sert l'interface web et son API sur le réseau local.
package httpapi

import (
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"path"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"deckdrop/internal/auth"
	"deckdrop/internal/clips"
	"deckdrop/internal/diag"
	"deckdrop/internal/favorites"
	"deckdrop/internal/files"
	"deckdrop/internal/games"
	"deckdrop/internal/history"
	"deckdrop/internal/inhibit"
	"deckdrop/internal/jobs"
	"deckdrop/internal/netinfo"
	"deckdrop/internal/pace"
	"deckdrop/internal/prefs"
	"deckdrop/internal/remote"
	"deckdrop/internal/running"
	"deckdrop/internal/saves"
	"deckdrop/internal/script"
	"deckdrop/internal/steam"
	"deckdrop/internal/system"
	"deckdrop/internal/trash"
	"deckdrop/internal/upload"
	"deckdrop/internal/usage"
	"deckdrop/internal/vfs"
)

const (
	cookieName = "deckdrop_session"
	// Un site tiers ne peut pas ajouter cet en-tête sans accord CORS, que nous ne donnons jamais.
	guardHeader = "X-DeckDrop"
)

type API struct {
	Auth      *auth.Auth
	Files     *files.Files
	Uploads   *upload.Manager
	Remotes   *remote.Store
	Jobs      *jobs.Manager
	Trash     *trash.Trash
	Favorites *favorites.Store
	Prefs     *prefs.Store
	History   *history.Store
	Games     *games.Library
	System    *system.System
	Spool     string // passage des envois vers un serveur distant
	Inhibit   *inhibit.Inhibitor
	Web       fs.FS
	Version   string
	Hostname  string
	// InBrowser indique que chaque navigateur garde ses favoris, réglages et serveurs.
	InBrowser func() bool
	// Uploaded est appelé à chaque fichier reçu.
	Uploaded func(path string, size int64)
	Usage    *usage.Analyzer
	// TrashAge est le délai, en jours, après lequel la corbeille se vide seule.
	TrashAge    func() int
	SetTrashAge func(days int) error
	Log         *diag.Log
	Scripts     *script.Runner
	// ScriptsOn est l'option du plugin ; voir ScriptsAllowed pour le droit réel.
	ScriptsOn func() bool
	Steam     *steam.Client
	Running   *running.Games
	Saves     *saves.Store
	// Pace limite les échanges avec le réseau, selon Speed : débit en Mo/s, seulement en jeu ou non.
	Pace     *pace.Limiter
	Speed    func() (limit int, game bool)
	SetSpeed func(limit int, game bool) error

	chunks   chan struct{} // borne la mémoire utilisée par les morceaux
	relays   relays
	reels    reels
	finished finished
	batches  sync.Mutex
	saving   sync.Mutex // un enregistrement de l'éditeur à la fois
}

func (a *API) Handler() http.Handler {
	a.chunks = make(chan struct{}, 6)
	private := http.NewServeMux()
	private.HandleFunc("GET /api/places", a.places)
	private.HandleFunc("GET /api/files", a.list)
	private.HandleFunc("GET /api/system", a.system)
	private.HandleFunc("GET /api/size", a.size)
	private.HandleFunc("GET /api/download", a.download)
	private.HandleFunc("GET /api/preview", a.preview)
	private.HandleFunc("GET /api/thumb", a.thumb)
	private.HandleFunc("GET /api/content", a.contentRead)
	private.HandleFunc("PUT /api/content", a.contentWrite)
	private.HandleFunc("POST /api/folders", a.mkdir)
	private.HandleFunc("POST /api/newfile", a.newFile)
	private.HandleFunc("POST /api/rename", a.rename)
	private.HandleFunc("POST /api/mode", a.mode)
	private.HandleFunc("GET /api/scripts", a.scripts(a.scriptList))
	private.HandleFunc("POST /api/scripts", a.scripts(a.scriptStart))
	private.HandleFunc("GET /api/scripts/{id}", a.scripts(a.scriptRead))
	private.HandleFunc("POST /api/scripts/{id}/input", a.scripts(a.scriptInput))
	private.HandleFunc("POST /api/scripts/{id}/stop", a.scripts(a.scriptStop))
	private.HandleFunc("GET /api/steam", a.steamLook)
	private.HandleFunc("POST /api/steam", a.steamAdd)
	private.HandleFunc("GET /api/jobs", a.jobList)
	private.HandleFunc("POST /api/jobs", a.jobStart)
	private.HandleFunc("DELETE /api/jobs/{id}", a.jobCancel)
	private.HandleFunc("POST /api/jobs/{id}/{action}", a.jobAction)
	private.HandleFunc("GET /api/trash", a.trashList)
	private.HandleFunc("POST /api/trash/restore", a.trashRestore)
	private.HandleFunc("POST /api/trash/purge", a.trashPurge)
	private.HandleFunc("GET /api/trash/auto", a.trashAutoGet)
	private.HandleFunc("PUT /api/trash/auto", a.trashAutoSet)
	private.HandleFunc("GET /api/search", a.search)
	private.HandleFunc("GET /api/usage", a.usage)
	private.HandleFunc("GET /api/duplicates", a.duplicates(false))
	private.HandleFunc("POST /api/duplicates", a.duplicates(true))
	private.HandleFunc("GET /api/tree", a.tree)
	private.HandleFunc("POST /api/archive", a.archive)
	private.HandleFunc("GET /api/report", a.report)
	private.HandleFunc("GET /api/favorites", a.favoriteList)
	private.HandleFunc("POST /api/favorites", a.favoriteSet)
	private.HandleFunc("GET /api/preferences", a.prefsGet)
	private.HandleFunc("PUT /api/preferences", a.prefsSet)
	private.HandleFunc("GET /api/history", a.historyList)
	private.HandleFunc("POST /api/history", a.historyAdd)
	private.HandleFunc("DELETE /api/history", a.historyClear)
	private.HandleFunc("GET /api/remotes", a.remoteList)
	private.HandleFunc("POST /api/remotes/restore", a.remoteRestore)
	private.HandleFunc("POST /api/remotes", a.remoteSave)
	private.HandleFunc("DELETE /api/remotes/{id}", a.remoteDelete)
	private.HandleFunc("GET /api/games", a.gameList)
	private.HandleFunc("GET /api/games/{id}/options", a.gameOptions)
	private.HandleFunc("PUT /api/games/{id}/options", a.setGameOptions)
	private.HandleFunc("GET /api/games/{id}/cover", a.gameImage("cover"))
	private.HandleFunc("PUT /api/games/{id}/cover", a.coverSet)
	private.HandleFunc("DELETE /api/games/{id}/cover", a.coverClear)
	private.HandleFunc("GET /api/games/{id}/saves", a.savesLook)
	private.HandleFunc("GET /api/games/{id}/saves/folder", a.savesFolder)
	private.HandleFunc("POST /api/games/{id}/saves", a.savesMake)
	private.HandleFunc("POST /api/games/{id}/saves/restore", a.savesRestore)
	private.HandleFunc("GET /api/games/{id}/icon", a.gameImage("icon"))
	private.HandleFunc("POST /api/uploads", a.uploadBegin)
	private.HandleFunc("POST /api/uploads/batch", a.uploadBatch)
	private.HandleFunc("PATCH /api/uploads/{id}", a.uploadWrite)
	private.HandleFunc("POST /api/uploads/{id}/finish", a.uploadFinish)
	private.HandleFunc("DELETE /api/uploads/{id}", a.uploadCancel)
	private.HandleFunc("POST /api/logout", a.logout)
	private.HandleFunc("GET /api/devices", a.deviceList)
	private.HandleFunc("DELETE /api/devices/{id}", a.deviceForget)
	private.HandleFunc("GET /api/speed", a.speedGet)
	private.HandleFunc("PUT /api/speed", a.speedSet)
	private.HandleFunc("GET /api/screenshots", a.screenshots)
	private.HandleFunc("/api/", func(w http.ResponseWriter, _ *http.Request) {
		fail(w, http.StatusNotFound, "not_found", "adresse inconnue")
	})

	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/session", a.session)
	mux.HandleFunc("POST /api/login", a.login)
	mux.Handle("/api/", a.requireSession(private))
	mux.HandleFunc("/", a.static)
	return a.protect(mux)
}

// protect bloque les clients extérieurs et les requêtes forgées par d'autres sites,
// que le mot de passe soit activé ou non.
func (a *API) protect(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Cross-Origin-Resource-Policy", "same-origin")
		h.Set("Content-Security-Policy", "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")

		client, err := netip.ParseAddrPort(r.RemoteAddr)
		if err != nil || !netinfo.Local(client.Addr()) {
			fail(w, http.StatusForbidden, "not_local", "accès réservé au réseau local")
			return
		}
		if !a.knownHost(r.Host) {
			fail(w, http.StatusMisdirectedRequest, "bad_host", "adresse non reconnue : utilise l'IP du Deck")
			return
		}
		scheme := "http://"
		if r.TLS != nil {
			scheme = "https://"
		}
		if o := r.Header.Get("Origin"); o != "" && o != scheme+r.Host {
			fail(w, http.StatusForbidden, "bad_origin", "requête refusée")
			return
		}
		if strings.HasPrefix(r.URL.Path, "/api/") {
			h.Set("Cache-Control", "no-store")
			// Une image ou un lien de téléchargement ne peut pas porter d'en-tête. Ces
			// lectures sont sans effet, et leur contenu reste illisible pour un autre site.
			plain := r.Method == http.MethodGet && (r.URL.Path == "/api/download" || r.URL.Path == "/api/preview" || r.URL.Path == "/api/thumb" || strings.HasSuffix(r.URL.Path, "/cover") || strings.HasSuffix(r.URL.Path, "/icon"))
			if !plain && r.Header.Get(guardHeader) == "" {
				fail(w, http.StatusForbidden, "bad_origin", "requête refusée")
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

// knownHost empêche un nom de domaine extérieur de viser le Deck (DNS rebinding).
func (a *API) knownHost(hostport string) bool {
	host := hostport
	if h, _, err := net.SplitHostPort(hostport); err == nil {
		host = h
	}
	if _, err := netip.ParseAddr(strings.Trim(host, "[]")); err == nil {
		return true
	}
	host = strings.ToLower(strings.TrimSuffix(host, "."))
	return slices.Contains([]string{"localhost", a.Hostname, a.Hostname + ".local"}, host)
}

func (a *API) authorized(r *http.Request) bool {
	if !a.Auth.Enabled() {
		return true
	}
	c, err := r.Cookie(cookieName)
	return err == nil && a.Auth.Valid(c.Value)
}

func (a *API) requireSession(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !a.authorized(r) {
			fail(w, http.StatusUnauthorized, "login", "connexion requise")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (a *API) session(w http.ResponseWriter, r *http.Request) {
	storage := "plugin"
	if a.InBrowser() {
		storage = "browser"
	}
	reply(w, map[string]any{
		"storage":    storage,
		"authorized": a.authorized(r),
		"auth":       a.Auth.Enabled(),
		"hostname":   a.Hostname,
		"version":    a.Version,
		"scripts":    a.ScriptsAllowed(),
	})
}

func (a *API) login(w http.ResponseWriter, r *http.Request) {
	var body struct{ Password, Token string }
	if !read(w, r, &body) {
		return
	}
	if !a.Auth.Enabled() {
		reply(w, map[string]bool{"ok": true})
		return
	}
	var session string
	var err error
	if body.Token != "" {
		session, err = a.Auth.LoginToken(body.Token, r.UserAgent())
	} else {
		client, _, _ := net.SplitHostPort(r.RemoteAddr)
		session, err = a.Auth.LoginPassword(body.Password, client, r.UserAgent())
	}
	if err != nil {
		failWith(w, err)
		return
	}
	http.SetCookie(w, &http.Cookie{
		Name: cookieName, Value: session, Path: "/", MaxAge: 90 * 24 * 3600,
		HttpOnly: true, SameSite: http.SameSiteStrictMode,
	})
	reply(w, map[string]bool{"ok": true})
}

func (a *API) logout(w http.ResponseWriter, r *http.Request) {
	if c, err := r.Cookie(cookieName); err == nil {
		if err := a.Auth.Logout(c.Value); err != nil {
			failWith(w, err)
			return
		}
	}
	http.SetCookie(w, &http.Cookie{Name: cookieName, Path: "/", MaxAge: -1, HttpOnly: true, SameSite: http.SameSiteStrictMode})
	reply(w, map[string]bool{"ok": true})
}

func (a *API) places(w http.ResponseWriter, _ *http.Request) { reply(w, a.Files.Places()) }

func (a *API) uploadWrite(w http.ResponseWriter, r *http.Request) {
	offset, err := strconv.ParseInt(r.URL.Query().Get("offset"), 10, 64)
	crc, crcErr := strconv.ParseUint(r.Header.Get("X-Chunk-CRC32"), 16, 32)
	if err != nil || crcErr != nil || r.ContentLength < 0 || r.ContentLength > upload.ChunkSize {
		failWith(w, upload.ErrRequest)
		return
	}
	data, ok := a.receive(w, r)
	if !ok {
		return
	}
	next, err := a.Uploads.Write(r.PathValue("id"), offset, uint32(crc), data)
	if errors.Is(err, upload.ErrOffset) {
		send(w, http.StatusConflict, map[string]any{"error": "offset", "message": err.Error(), "offset": next})
		return
	}
	if err != nil {
		failWith(w, err)
		return
	}
	reply(w, map[string]int64{"offset": next})
}

// receive lit un corps de taille connue, en bornant la mémoire et la durée.
func (a *API) receive(w http.ResponseWriter, r *http.Request) ([]byte, bool) {
	defer a.Inhibit.Hold()()
	select {
	case a.chunks <- struct{}{}:
		defer func() { <-a.chunks }()
	case <-r.Context().Done():
		return nil, false
	}
	// Une connexion figée ne doit pas retenir une place indéfiniment.
	limit := 2 * time.Minute
	if a.Pace.Rate() > 0 {
		limit = 15 * time.Minute // lent parce qu'on l'a demandé
	}
	_ = http.NewResponseController(w).SetReadDeadline(time.Now().Add(limit))
	data := make([]byte, r.ContentLength)
	if _, err := io.ReadFull(a.Pace.Reader(r.Context(), r.Body), data); err != nil {
		fail(w, http.StatusBadRequest, "interrupted", "morceau incomplet")
		return nil, false
	}
	return data, true
}

// static sert l'interface. Les adresses inconnues renvoient la page principale.
func (a *API) static(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "méthode refusée", http.StatusMethodNotAllowed)
		return
	}
	name := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
	data, err := fs.ReadFile(a.Web, name)
	if err != nil {
		if path.Ext(name) != "" {
			http.NotFound(w, r)
			return
		}
		name = "index.html"
		if data, err = fs.ReadFile(a.Web, name); err != nil {
			http.Error(w, "Interface web absente de cette version.", http.StatusInternalServerError)
			return
		}
	}
	kind := mime.TypeByExtension(path.Ext(name))
	w.Header().Set("Content-Type", kind)
	if strings.HasPrefix(name, "assets/") { // noms uniques à chaque version
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	} else {
		w.Header().Set("Cache-Control", "no-cache")
	}
	w.Write(data)
}

func read(w http.ResponseWriter, r *http.Request, into any) bool {
	return readMax(w, r, into, 64<<10)
}

func readMax(w http.ResponseWriter, r *http.Request, into any, limit int64) bool {
	_ = http.NewResponseController(w).SetReadDeadline(time.Now().Add(15 * time.Second))
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, limit)).Decode(into); err != nil {
		fail(w, http.StatusBadRequest, "bad_request", "demande illisible")
		return false
	}
	return true
}

func reply(w http.ResponseWriter, v any) { send(w, http.StatusOK, v) }

func send(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func fail(w http.ResponseWriter, status int, code, message string) {
	send(w, status, map[string]string{"error": code, "message": message})
}

// failWith associe chaque erreur à un code stable que l'interface traduit.
func failWith(w http.ResponseWriter, err error) {
	if c := (*jobs.ConflictError)(nil); errors.As(err, &c) {
		send(w, http.StatusConflict, map[string]any{"error": "conflict", "message": err.Error(), "names": c.Names})
		return
	}
	if h := (*remote.HostKeyError)(nil); errors.As(err, &h) {
		send(w, http.StatusConflict, map[string]any{"error": "host_key", "message": err.Error(), "host_key": h.Key, "fingerprint": h.Fingerprint, "changed": h.Changed})
		return
	}
	status, code, known := classify(err)
	if known != nil {
		fail(w, status, code, known.Error())
		return
	}
	log.Printf("erreur interne : %v", err)
	fail(w, status, code, "erreur interne, voir le journal du plugin")
}

// classify renvoie l'état HTTP, le code, et l'erreur connue correspondante s'il y en a une.
func classify(err error) (int, string, error) {
	for _, k := range []struct {
		err    error
		status int
		code   string
	}{
		{auth.ErrWrong, http.StatusUnauthorized, "wrong_password"},
		{auth.ErrToken, http.StatusUnauthorized, "token_expired"},
		{auth.ErrTooMany, http.StatusTooManyRequests, "too_many"},
		{vfs.ErrPath, http.StatusBadRequest, "bad_path"},
		{vfs.ErrName, http.StatusBadRequest, "bad_name"},
		{vfs.ErrReserved, http.StatusForbidden, "reserved"},
		{vfs.ErrNotDir, http.StatusBadRequest, "not_dir"},
		{vfs.ErrProtected, http.StatusForbidden, "protected"},
		{vfs.ErrUnsupported, http.StatusBadRequest, "unsupported"},
		{files.ErrNoRights, http.StatusBadRequest, "no_rights"},
		{errScriptsOff, http.StatusForbidden, "scripts_off"},
		{script.ErrKind, http.StatusBadRequest, "not_script"},
		{script.ErrBusy, http.StatusConflict, "scripts_busy"},
		{script.ErrUnknown, http.StatusNotFound, "script_gone"},
		{script.ErrEnded, http.StatusConflict, "script_ended"},
		{script.ErrVisible, http.StatusConflict, "script_visible"},
		{saves.ErrNothing, http.StatusBadRequest, "no_saves"},
		{saves.ErrArchive, http.StatusBadRequest, "bad_save"},
		{clips.ErrFormat, http.StatusUnsupportedMediaType, "bad_clip"},
		{saves.ErrMissing, http.StatusConflict, "game_missing"},
		{saves.ErrPlaying, http.StatusConflict, "playing"},
		{saves.ErrRoom, http.StatusInsufficientStorage, "no_space"},
		{steam.ErrSilent, http.StatusGatewayTimeout, "steam_silent"},
		{steam.ErrFailed, http.StatusBadGateway, "steam_failed"},
		{trash.ErrUnavailable, http.StatusConflict, "no_trash"},
		{prefs.ErrInvalid, http.StatusBadRequest, "bad_request"},
		{history.ErrInvalid, http.StatusBadRequest, "bad_request"},
		{favorites.ErrFull, http.StatusConflict, "too_many_favorites"},
		{jobs.ErrEncrypted, http.StatusConflict, "archive_locked"},
		{jobs.ErrPassword, http.StatusForbidden, "archive_password"},
		{jobs.ErrArchive, http.StatusBadRequest, "bad_archive"},
		{jobs.ErrRequest, http.StatusBadRequest, "bad_job"},
		{remote.ErrUnknown, http.StatusNotFound, "unknown_remote"},
		{remote.ErrInvalid, http.StatusBadRequest, "bad_remote"},
		{remote.ErrSecret, http.StatusBadRequest, "need_secret"},
		{upload.ErrExists, http.StatusConflict, "exists"},
		{upload.ErrTarget, http.StatusConflict, "bad_target"},
		{upload.ErrUnknown, http.StatusNotFound, "unknown_upload"},
		{upload.ErrBusy, http.StatusConflict, "busy"},
		{upload.ErrChecksum, http.StatusUnprocessableEntity, "checksum"},
		{upload.ErrSize, http.StatusUnprocessableEntity, "size"},
		{upload.ErrSpace, http.StatusInsufficientStorage, "no_space"},
		{upload.ErrRequest, http.StatusBadRequest, "bad_request"},
		{syscall.ENOSPC, http.StatusInsufficientStorage, "no_space"},
		{syscall.EDQUOT, http.StatusInsufficientStorage, "no_space"},
		{syscall.EROFS, http.StatusForbidden, "read_only"},
		{fs.ErrNotExist, http.StatusNotFound, "not_found"},
		{fs.ErrPermission, http.StatusForbidden, "denied"},
		{fs.ErrExist, http.StatusConflict, "exists"},
	} {
		if errors.Is(err, k.err) {
			return k.status, k.code, k.err
		}
	}
	return http.StatusInternalServerError, "internal", nil
}
