package httpapi

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// Chaque code d'erreur doit avoir son texte, en français et en anglais, dans la page.
func TestTextesDesErreurs(t *testing.T) {
	texts, err := os.ReadFile("../../../../web/src/i18n.ts")
	if err != nil {
		t.Skip("interface absente :", err)
	}
	code := regexp.MustCompile(`http\.Status\w+, "([a-z_]+)"`)
	files, _ := filepath.Glob("*.go")
	seen := 0
	for _, name := range files {
		if strings.HasSuffix(name, "_test.go") {
			continue
		}
		raw, err := os.ReadFile(name)
		if err != nil {
			t.Fatal(err)
		}
		for _, m := range code.FindAllStringSubmatch(string(raw), -1) {
			seen++
			if !strings.Contains(string(texts), `"error.`+m[1]+`":`) {
				t.Errorf("%s : pas de texte pour « %s »", name, m[1])
			}
		}
	}
	if seen < 40 {
		t.Error("codes non reconnus, seulement", seen)
	}
}
