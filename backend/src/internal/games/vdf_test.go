package games

import "testing"

func TestTexte(t *testing.T) {
	n, err := parseText("// commentaire\n\"LibraryFolders\" { \"0\" { \"path\" \"/a \\\"b\\\"\" } \"1\" { path /c } }")
	if err != nil {
		t.Fatal(err)
	}
	list := n.child("libraryfolders")
	if len(list.order) != 2 || list.child("0").values["path"] != `/a "b"` || list.child("1").values["path"] != "/c" {
		t.Fatalf("%+v", list)
	}
	if n.child("absent").child("rien").values["x"] != "" {
		t.Fatal("un bloc absent doit être vide")
	}
}

// Un fichier abîmé doit donner une erreur, jamais arrêter le serveur.
func FuzzTexte(f *testing.F) {
	for _, s := range []string{"", "\"", "\"a", "{", "}", "\"a\" {", "\"a\" \"\\", "a b c", "/", "//"} {
		f.Add(s)
	}
	f.Fuzz(func(t *testing.T, s string) { _, _ = parseText(s) })
}

func FuzzBinaire(f *testing.F) {
	for _, s := range []string{"", "\x00", "\x00a", "\x00a\x00", "\x02a\x00\x01", "\x01a\x00b", "\x07a\x00", "\x08", "\x00a\x00\x08\x08"} {
		f.Add([]byte(s))
	}
	f.Fuzz(func(t *testing.T, b []byte) { _, _ = parseBinary(b) })
}
