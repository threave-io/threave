package store

import "errors"

var (
	ErrArchiveConflict = errors.New("session tree changed or is running")
	ErrInvalidArgument = errors.New("store: invalid argument")
	ErrNotFound        = errors.New("store: not found")
)
