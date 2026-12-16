package remote

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"net"
	"strconv"
	"time"

	"golang.org/x/crypto/ssh"
)

// HostKeyError demande à l'utilisateur de vérifier l'identité d'un serveur SFTP.
type HostKeyError struct {
	Key         string `json:"host_key"`
	Fingerprint string `json:"fingerprint"`
	Changed     bool   `json:"changed"`
}

func (e *HostKeyError) Error() string { return "identité du serveur à confirmer : " + e.Fingerprint }

// checkHostKey lit l'identité du serveur avant tout envoi d'identifiant.
func checkHostKey(ctx context.Context, c Config) error {
	port := c.Port
	if port == 0 {
		port = 22
	}
	conn, err := (&net.Dialer{Timeout: 10 * time.Second}).DialContext(ctx, "tcp", net.JoinHostPort(c.Host, strconv.Itoa(port)))
	if err != nil {
		return err
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(15 * time.Second))

	seen := errors.New("clé reçue")
	var offered ssh.PublicKey
	_, _, _, err = ssh.NewClientConn(conn, c.Host, &ssh.ClientConfig{
		User: "deckdrop",
		HostKeyCallback: func(_ string, _ net.Addr, key ssh.PublicKey) error {
			offered = key
			return seen // coupe la connexion avant l'authentification
		},
	})
	if offered == nil {
		return fmt.Errorf("ce serveur ne répond pas en SSH : %w", err)
	}
	key := offered.Type() + " " + base64.StdEncoding.EncodeToString(offered.Marshal())
	if key == c.HostKey {
		return nil
	}
	return &HostKeyError{Key: key, Fingerprint: ssh.FingerprintSHA256(offered), Changed: c.HostKey != ""}
}
