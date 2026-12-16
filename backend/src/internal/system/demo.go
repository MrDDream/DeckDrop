//go:build demo

package system

import "path/filepath"

// La démo tourne dans un petit espace en mémoire : ses chiffres sont inventés.
func init() {
	const gb = 1 << 30
	simulate = func(i *Info) {
		i.OS, i.Build, i.Model = "SteamOS 3.8", "simulation", "Steam Deck OLED"
		card := ""
		if len(i.Volumes) > 1 {
			card = i.Volumes[1].Path
		}
		i.Volumes = []Volume{
			{Internal: true, Path: "/home/deck", Total: 475 * gb, Free: 131 * gb, Parts: []Part{
				{"games", 236 * gb}, {"gamedata", 31 * gb}, {"files", 42 * gb}, {"roms", 18 * gb}, {"trash", 3 * gb}, {"other", 14 * gb},
			}},
			{Name: filepath.Base(card), Path: card, Total: 238 * gb, Free: 96 * gb, Parts: []Part{
				{"games", 121 * gb}, {"files", 20 * gb}, {"other", gb},
			}},
		}
		if card == "" {
			i.Volumes = i.Volumes[:1]
		}
	}
}
