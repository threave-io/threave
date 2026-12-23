//go:build !darwin && !linux

package workspacewatch

import (
	"io/fs"
	"os"
)

func changeTime(fs.FileInfo) int {
	return 0
}

func openSnapshotFile(path string) (*os.File, error) {
	return os.Open(path)
}
