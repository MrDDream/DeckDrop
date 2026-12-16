//go:build demo

package update

// La démo montre le message sans interroger GitHub.
func init() { simulate = &Release{Version: "9.9.9", URL: "demo", Hash: "demo"} }
