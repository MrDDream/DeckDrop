package files

import (
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestVolumesIgnoreUneCarteRetiree(t *testing.T) {
	oldRoot, oldMounted := mediaRoot, mounted
	t.Cleanup(func() { mediaRoot, mounted = oldRoot, oldMounted })
	mediaRoot = t.TempDir()
	card, gone := filepath.Join(mediaRoot, "deck/Carte"), filepath.Join(mediaRoot, "deck/Retiree")
	for _, d := range []string{card, gone} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	f := &Files{Home: "/home/deck"}
	// Deux simples dossiers, sur le même volume que leur parent.
	if got := f.Volumes(); len(got) != 0 {
		t.Fatalf("dossiers non montés listés : %v", got)
	}
	mounted = func(p string) bool { return p == card }
	if got := f.Volumes(); !slices.Equal(got, []string{card}) {
		t.Fatalf("volumes = %v", got)
	}
}
