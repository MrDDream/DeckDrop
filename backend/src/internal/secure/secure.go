// Package secure ajoute HTTPS sur le port HTTP existant. Les navigateurs réservent
// l'accès au disque de l'appareil aux pages sécurisées.
package secure

import (
	"bufio"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"math/big"
	"net"
	"os"
	"path/filepath"
	"sync"
	"time"
)

// Certificate relit ou crée le certificat du Deck. Il doit rester le même d'un
// démarrage à l'autre, sinon le navigateur redemanderait chaque fois de l'accepter.
func Certificate(dir, hostname string) (tls.Certificate, error) {
	path := filepath.Join(dir, "certificat.pem")
	if c, err := tls.LoadX509KeyPair(path, path); err == nil && time.Until(c.Leaf.NotAfter) > 30*24*time.Hour {
		return c, nil
	}
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return tls.Certificate{}, err
	}
	serial, err := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 120))
	if err != nil {
		return tls.Certificate{}, err
	}
	template := &x509.Certificate{
		SerialNumber: serial,
		Subject:      pkix.Name{CommonName: "DeckDrop (" + hostname + ")"},
		NotBefore:    time.Now().Add(-24 * time.Hour), // l'horloge de l'appareil peut retarder
		NotAfter:     time.Now().AddDate(5, 0, 0),
		KeyUsage:     x509.KeyUsageDigitalSignature,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		DNSNames:     []string{hostname, hostname + ".local", "localhost"},
	}
	der, err := x509.CreateCertificate(rand.Reader, template, template, key.Public(), key)
	if err != nil {
		return tls.Certificate{}, err
	}
	private, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		return tls.Certificate{}, err
	}
	content := append(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}), pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: private})...)
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, content, 0o600); err != nil {
		return tls.Certificate{}, err
	}
	if err := os.Rename(tmp, path); err != nil {
		return tls.Certificate{}, err
	}
	return tls.X509KeyPair(content, content)
}

// Listen accepte HTTP et HTTPS sur la même écoute, selon le premier octet reçu.
func Listen(l net.Listener, c tls.Certificate) net.Listener {
	s := &listener{Listener: l, ready: make(chan net.Conn), closed: make(chan struct{}),
		config: &tls.Config{Certificates: []tls.Certificate{c}, MinVersion: tls.VersionTLS12, NextProtos: []string{"http/1.1"}}}
	go s.accept()
	return s
}

type listener struct {
	net.Listener
	config *tls.Config
	ready  chan net.Conn
	closed chan struct{}
	once   sync.Once
	err    error
}

func (l *listener) stop(err error) {
	l.once.Do(func() {
		l.err = err
		close(l.closed)
	})
}

func (l *listener) accept() {
	for {
		c, err := l.Listener.Accept()
		if err != nil {
			if t, ok := err.(interface{ Temporary() bool }); ok && t.Temporary() {
				time.Sleep(50 * time.Millisecond)
				continue
			}
			l.stop(err)
			return
		}
		go l.sort(c) // un client muet ne doit pas bloquer les autres
	}
}

func (l *listener) sort(c net.Conn) {
	buffered := bufio.NewReaderSize(c, 16)
	_ = c.SetReadDeadline(time.Now().Add(10 * time.Second))
	first, err := buffered.Peek(1)
	if err != nil {
		c.Close()
		return
	}
	_ = c.SetReadDeadline(time.Time{})
	var out net.Conn = &peeked{c, buffered}
	if first[0] == 0x16 { // début d'une négociation TLS
		out = tls.Server(out, l.config)
	}
	select {
	case l.ready <- out:
	case <-l.closed:
		c.Close()
	}
}

func (l *listener) Accept() (net.Conn, error) {
	select {
	case c := <-l.ready:
		return c, nil
	case <-l.closed:
		return nil, l.err
	}
}

func (l *listener) Close() error {
	l.stop(net.ErrClosed)
	return l.Listener.Close()
}

type peeked struct {
	net.Conn
	r *bufio.Reader
}

func (p *peeked) Read(b []byte) (int, error) { return p.r.Read(b) }
