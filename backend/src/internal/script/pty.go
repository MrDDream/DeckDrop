package script

import (
	"fmt"
	"os"

	"golang.org/x/sys/unix"
)

// openTerminal crée un terminal virtuel : sudo et « read » n'acceptent de demander
// quelque chose que dans un terminal.
func openTerminal() (master, slave *os.File, err error) {
	fd, err := unix.Open("/dev/ptmx", unix.O_RDWR|unix.O_NOCTTY|unix.O_CLOEXEC|unix.O_NONBLOCK, 0)
	if err != nil {
		return nil, nil, fmt.Errorf("terminal indisponible : %w", err)
	}
	master = os.NewFile(uintptr(fd), "/dev/ptmx")
	var n int
	if err = unix.IoctlSetPointerInt(fd, unix.TIOCSPTLCK, 0); err == nil {
		n, err = unix.IoctlGetInt(fd, unix.TIOCGPTN)
	}
	if err == nil {
		err = unix.IoctlSetWinsize(fd, unix.TIOCSWINSZ, &unix.Winsize{Row: 40, Col: 110})
	}
	if err == nil {
		slave, err = os.OpenFile(fmt.Sprintf("/dev/pts/%d", n), os.O_RDWR|unix.O_NOCTTY, 0)
	}
	if err != nil {
		master.Close()
		return nil, nil, fmt.Errorf("terminal indisponible : %w", err)
	}
	return master, slave, nil
}

// hidden indique que le terminal n'affiche pas la saisie, et line qu'il attend une ligne.
func hidden(master *os.File) (hidden, line bool) {
	raw, err := master.SyscallConn()
	if err != nil {
		return false, false
	}
	_ = raw.Control(func(fd uintptr) {
		if t, err := unix.IoctlGetTermios(int(fd), unix.TCGETS); err == nil {
			hidden, line = t.Lflag&unix.ECHO == 0, t.Lflag&unix.ICANON != 0
		}
	})
	return hidden, line
}
