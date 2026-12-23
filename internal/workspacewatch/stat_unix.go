//go:build darwin || linux

package workspacewatch

import (
	"os"

	"golang.org/x/sys/unix"
)

func openSnapshotFile(path string) (*os.File, error) {
	return os.OpenFile(path, os.O_RDONLY|unix.O_NONBLOCK|unix.O_NOFOLLOW, 0)
}
