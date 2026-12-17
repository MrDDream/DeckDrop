package diag

import (
	"strings"
	"testing"
)

// Chaque genre de travail écrit un chemin dans le journal, parfois sans « / » au début.
func TestCleanTravaux(t *testing.T) {
	for _, kind := range []string{"copy", "sync", "move", "extract", "compress", "trash", "delete"} {
		for _, path := range []string{"/home/deck/Secret gardé/note.txt", "Secret gardé/note.txt"} {
			got := Clean("2026-12-17 13:00:00 "+kind+" "+path+" : open "+path+": permission denied", nil)
			if strings.Contains(got[:strings.LastIndex(got, "open")], "Secret") || !strings.Contains(got, kind) {
				t.Errorf("%s %s : %s", kind, path, got)
			}
		}
	}
}

func TestCleanSauvegardes(t *testing.T) {
	for _, message := range []string{
		"sauvegarde : rename /home/deck/Secret a /home/deck/Secret b: file exists",
		"sauvegarde : l'ancien dossier est resté dans /home/deck/Secret jeu : rename /home/deck/Secret /x: refusé",
		"archive : open /home/deck/Secret.zip: no such file",
		"reprise de sync /home/deck/Secret",
	} {
		if got := Clean(message, nil); strings.Contains(got, "Secret") {
			t.Error(got)
		}
	}
}
