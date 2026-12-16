package config

import "testing"

func TestDemarrage(t *testing.T) {
	dir := t.TempDir()
	open := func(boot string) *Store {
		t.Helper()
		s, err := Open(dir)
		if err != nil {
			t.Fatal(err)
		}
		if err := s.Booted(boot); err != nil {
			t.Fatal(err)
		}
		return s
	}
	check := func(when string, s *Store, want bool) {
		t.Helper()
		if s.Get().Enabled != want {
			t.Errorf("%s : actif = %v", when, !want)
		}
	}
	s := open("a")
	check("installation", s, false)
	_ = s.Update(func(d *Data) { d.Enabled = true })
	check("relance du plugin", open("a"), true)
	check("identifiant illisible", open(""), true)
	s = open("b")
	check("nouvel allumage", s, false)
	_ = s.Update(func(d *Data) { d.Autostart = true })
	check("option activée", open("b"), false)
	s = open("c")
	check("allumage avec l'option", s, true)
	_ = s.Update(func(d *Data) { d.Enabled = false })
	check("éteint à la main", open("c"), false)
	check("allumage suivant", open("d"), true)
}

// Une version précédente n'a pas noté l'allumage : la mise à jour ne coupe pas la page.
func TestAncienneVersion(t *testing.T) {
	s, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	_ = s.Update(func(d *Data) { d.Enabled = true })
	if err := s.Booted("a"); err != nil || !s.Get().Enabled {
		t.Fatal(err, s.Get())
	}
}
