// Package diag garde les derniers messages du serveur et en retire ce qui est personnel,
// pour joindre un rapport à un signalement de bug.
package diag

import (
	"bytes"
	"net"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
)

const kept = 200

// Log retient les derniers messages, en plus de les laisser passer.
type Log struct {
	mu    sync.Mutex
	lines []string
}

func (l *Log) Write(b []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	for text := range bytes.Lines(b) {
		l.lines = append(l.lines, time.Now().Format("2006-01-02 15:04:05 ")+strings.TrimRight(string(text), "\n"))
	}
	if extra := len(l.lines) - kept; extra > 0 {
		l.lines = slices.Clone(l.lines[extra:])
	}
	return len(b), nil
}

func (l *Log) Lines() []string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return slices.Clone(l.lines)
}

var (
	quoted  = regexp.MustCompile(`"[^"]*"|«[^»]*»`)
	subject = regexp.MustCompile(`(^|\s)(copy|sync|move|extract|compress|trash|delete) .*? : `)
	address = regexp.MustCompile(`[a-zA-Z][a-zA-Z0-9+.-]*://\S+`)
	// Un chemin peut contenir des espaces : tout part jusqu'au « : » suivant.
	route  = regexp.MustCompile(`(^|[\s(=,])/[^:\n]*`)
	number = regexp.MustCompile(`\b\d{1,3}(?:\.\d{1,3}){3}\b|\[[0-9a-fA-F:.%a-z]+\]|\b(?:[0-9a-fA-F]{1,4}:){2,}[0-9a-fA-F:]+\b`)
	lookup = regexp.MustCompile(`\blookup \S+`)
)

// Clean retire d'un message les chemins, les adresses et les mots donnés : noms, comptes
// et adresses des serveurs enregistrés.
func Clean(message string, secrets []string) string {
	stamp := ""
	if len(message) > 20 && message[4] == '-' && message[10] == ' ' { // la date ressemble à une adresse
		stamp, message = message[:20], message[20:]
	}
	message = address.ReplaceAllString(message, "<adresse>")
	message = quoted.ReplaceAllString(message, "<nom>")
	message = subject.ReplaceAllString(message, "$1$2 <chemin> : ")
	message = lookup.ReplaceAllString(message, "lookup <adresse>")
	message = number.ReplaceAllString(message, "<adresse>")
	message = route.ReplaceAllString(message, "$1<chemin>")
	for _, s := range words(secrets) {
		message = regexp.MustCompile(`(?i)`+regexp.QuoteMeta(s)).ReplaceAllString(message, "<serveur>")
	}
	return stamp + message
}

// words range les mots à cacher du plus long au plus court, sans les trop courts.
func words(secrets []string) []string {
	var out []string
	for _, s := range secrets {
		out = append(out, s)
		if u, err := url.Parse(s); err == nil {
			out = append(out, u.Hostname())
		}
		if host, _, err := net.SplitHostPort(s); err == nil {
			out = append(out, host)
		}
	}
	out = slices.DeleteFunc(out, func(s string) bool { return len(s) < 3 })
	slices.SortFunc(out, func(a, b string) int { return len(b) - len(a) })
	return slices.Compact(out)
}
