package workspacewatch

import (
	"io/fs"
	"syscall"
)

func changeTime(info fs.FileInfo) syscall.Timespec {
	return info.Sys().(*syscall.Stat_t).Ctimespec
}
