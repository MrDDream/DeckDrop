package inhibit

import (
	"testing"
	"time"
)

func TestVerrou(t *testing.T) {
	refuse := []string{"sh", "-c", "echo refus >&2; exit 1"}
	for name, c := range map[string]struct {
		commands [][]string
		want     State
		detail   string
	}{
		"première":  {[][]string{{"cat"}, refuse}, Active, ""},
		"seconde":   {[][]string{refuse, {"cat"}}, Active, ""},
		"absente":   {[][]string{{"commande-inconnue"}, {"cat"}}, Active, ""},
		"refusées":  {[][]string{refuse, refuse}, Denied, "refus"},
		"introuvée": {[][]string{refuse, {"commande-inconnue"}}, Denied, `exec: "commande-inconnue": executable file not found in $PATH`},
	} {
		i := &Inhibitor{state: Idle, commands: c.commands}
		if state, detail := i.Test(); state != c.want || detail != c.detail {
			t.Errorf("%s : %s %q", name, state, detail)
		}
		i.Close()
		if state, _ := i.Status(); c.want == Active && state != Idle {
			t.Errorf("%s : verrou gardé après l'arrêt", name)
		}
	}
}

// Un refus au démarrage du Deck ne doit pas durer toute la session.
func TestNouvelEssai(t *testing.T) {
	i := &Inhibitor{state: Idle, commands: [][]string{{"false"}}}
	i.Test()
	i.commands = [][]string{{"cat"}}
	i.Hold()()
	if state, _ := i.Status(); state != Denied {
		t.Fatal("un nouvel essai à chaque fichier serait du bruit :", state)
	}
	i.mu.Lock()
	i.denied = time.Now().Add(-2 * retry)
	i.mu.Unlock()
	i.Hold()()
	if state, _ := i.Status(); state != Active {
		t.Fatal(state)
	}
	i.Close()
}
