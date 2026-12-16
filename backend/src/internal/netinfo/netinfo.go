// Package netinfo trouve les adresses par lesquelles joindre le Deck.
package netinfo

import (
	"net"
	"net/netip"
	"os"
	"slices"
	"strings"
)

var virtual = []string{"docker", "veth", "br-", "virbr", "podman", "lxc", "tun", "wg", "tailscale", "zt"}

// Addresses renvoie les IPv4 locales, celle de la connexion principale en premier.
func Addresses() []string {
	out := []string{}
	// Aucun paquet n'est émis : cela demande seulement au noyau quelle interface il utiliserait.
	if c, err := net.Dial("udp4", "192.0.2.1:9"); err == nil {
		if a, ok := netip.AddrFromSlice(c.LocalAddr().(*net.UDPAddr).IP.To4()); ok && a.IsPrivate() {
			out = append(out, a.String())
		}
		c.Close()
	}
	interfaces, _ := net.Interfaces()
	for _, i := range interfaces {
		if i.Flags&net.FlagUp == 0 || i.Flags&net.FlagLoopback != 0 ||
			slices.ContainsFunc(virtual, func(p string) bool { return strings.HasPrefix(i.Name, p) }) {
			continue
		}
		addresses, _ := i.Addrs()
		for _, a := range addresses {
			prefix, err := netip.ParsePrefix(a.String())
			if err != nil || !prefix.Addr().Is4() || !prefix.Addr().IsPrivate() {
				continue
			}
			if s := prefix.Addr().String(); !slices.Contains(out, s) {
				out = append(out, s)
			}
		}
	}
	return out
}

// Hostname renvoie le nom court de la machine, en minuscules.
func Hostname() string {
	name, _ := os.Hostname()
	name, _, _ = strings.Cut(name, ".")
	return strings.ToLower(name)
}

var shared = netip.MustParsePrefix("100.64.0.0/10") // utilisé par les VPN comme Tailscale

// Local indique si un client vient d'un réseau privé.
func Local(a netip.Addr) bool {
	a = a.Unmap()
	return a.IsPrivate() || a.IsLoopback() || a.IsLinkLocalUnicast() || shared.Contains(a)
}
