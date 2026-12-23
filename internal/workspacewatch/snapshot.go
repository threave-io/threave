package workspacewatch

import (
	"context"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

const (
	maxWorkspaceEntries = 16000
	maxGitEntries       = 4000
	maxDirectoryEntries = 4096
	maxTreeDepth        = 64
	maxGitPointerBytes  = 4096
)

type fileState struct {
	info            fs.FileInfo
	trackDirModTime bool
}

type snapshot map[string]fileState

func (s snapshot) partial() bool {
	for _, state := range s {
		if state.trackDirModTime || (state.info.IsDir() && state.info.Name() != ".git" && skipWorkspaceDirectory(state.info)) {
			return true
		}
	}
	return false
}

func (s snapshot) equal(other snapshot) bool {
	if len(s) != len(other) {
		return false
	}
	for path, before := range s {
		after, ok := other[path]
		if !ok || !os.SameFile(before.info, after.info) || before.info.Mode() != after.info.Mode() {
			return false
		}
		switch {
		case before.trackDirModTime != after.trackDirModTime:
			return false
		case before.trackDirModTime || !before.info.IsDir():
			if before.info.Size() != after.info.Size() ||
				!before.info.ModTime().Equal(after.info.ModTime()) ||
				changeTime(before.info) != changeTime(after.info) {
				return false
			}
		}
	}
	return true
}

func takeSnapshot(ctx context.Context, root string) snapshot {
	state := make(snapshot)
	budget := maxWorkspaceEntries
	state.scanTree(ctx, root, &budget, nil, skipWorkspaceDirectory)
	if entry, ok := state[root]; ctx.Err() == nil && ok && entry.info.IsDir() {
		state.scanGit(ctx, root)
	}
	return state
}

type scannedDirectory struct {
	path  string
	info  fs.FileInfo
	depth int
}

// Read directories in small chunks and visit shallow paths first. A directory
// that exceeds a scan limit retains its own mtime to detect structural changes.
func (s snapshot) scanTree(ctx context.Context, root string, budget *int, skipEntry func(fs.DirEntry) bool, skipDirectory func(fs.FileInfo) bool) {
	info, err := os.Lstat(root)
	if err != nil {
		return
	}
	s[root] = fileState{info: info}
	if !info.IsDir() {
		return
	}

	dirs := []scannedDirectory{{path: root, info: info}}
	for len(dirs) > 0 && ctx.Err() == nil {
		dir := dirs[0]
		dirs = dirs[1:]
		if *budget == 0 || dir.depth == maxTreeDepth {
			s[dir.path] = fileState{info: dir.info, trackDirModTime: true}
			continue
		}
		file, err := openSnapshotFile(dir.path)
		if err != nil {
			continue
		}
		current, err := file.Stat()
		if err != nil || !os.SameFile(dir.info, current) {
			file.Close()
			continue
		}

		remaining := maxDirectoryEntries
		for remaining > 0 && *budget > 0 && ctx.Err() == nil {
			entries, readErr := file.ReadDir(min(128, remaining, *budget))
			remaining -= len(entries)
			*budget -= len(entries)
			for _, entry := range entries {
				if skipEntry != nil && skipEntry(entry) {
					continue
				}
				info, err := entry.Info()
				if err != nil {
					continue
				}
				path := filepath.Join(dir.path, entry.Name())
				s[path] = fileState{info: info}
				if info.IsDir() && (skipDirectory == nil || !skipDirectory(info)) {
					dirs = append(dirs, scannedDirectory{path: path, info: info, depth: dir.depth + 1})
				}
			}
			if readErr != nil {
				break
			}
		}
		file.Close()
		if remaining == 0 || *budget == 0 {
			s[dir.path] = fileState{info: dir.info, trackDirModTime: true}
		}
	}
}

func skipWorkspaceDirectory(entry fs.FileInfo) bool {
	switch entry.Name() {
	case ".git", "node_modules", ".next", ".cache", ".tmp":
		return true
	default:
		return false
	}
}

func (s snapshot) scanGit(ctx context.Context, root string) {
	gitDir, commonDir := findGitDirs(root)
	if gitDir == "" {
		return
	}
	for _, name := range []string{
		"HEAD", "index", "commondir", "config.worktree", "ORIG_HEAD", "FETCH_HEAD", "MERGE_HEAD", "CHERRY_PICK_HEAD",
		"REVERT_HEAD", "REBASE_HEAD", "BISECT_START", "rebase-apply", "rebase-merge",
	} {
		s.statGit(filepath.Join(gitDir, name))
	}
	for _, name := range []string{"config", "packed-refs", "shallow", "info/exclude"} {
		s.statGit(filepath.Join(commonDir, name))
	}
	for _, dir := range []string{commonDir, gitDir} {
		// Give each refs tree its own budget so packed and per-worktree
		// metadata remains observable in repositories with many loose refs.
		for _, name := range []string{"refs", "reftable"} {
			budget := maxGitEntries
			s.scanTree(ctx, filepath.Join(dir, name), &budget, func(entry fs.DirEntry) bool {
				return strings.HasSuffix(entry.Name(), ".lock")
			}, nil)
		}
		if commonDir == gitDir {
			break
		}
	}
}

func (s snapshot) statGit(path string) {
	if info, err := os.Lstat(path); err == nil {
		s[path] = fileState{info: info}
	}
}

func findGitDirs(root string) (gitDir, commonDir string) {
	for dir := root; ; dir = filepath.Dir(dir) {
		marker := filepath.Join(dir, ".git")
		info, err := os.Lstat(marker)
		if err == nil {
			gitDir = marker
			if !info.IsDir() {
				value := readGitPointer(marker)
				const prefix = "gitdir: "
				if !strings.HasPrefix(value, prefix) {
					return "", ""
				}
				gitDir = resolveGitPointer(dir, strings.TrimPrefix(value, prefix))
			}
			if head, err := os.Lstat(filepath.Join(gitDir, "HEAD")); err != nil || !head.Mode().IsRegular() {
				return "", ""
			}
			commonDir = gitDir
			if value := readGitPointer(filepath.Join(gitDir, "commondir")); value != "" {
				commonDir = resolveGitPointer(gitDir, value)
			}
			return gitDir, commonDir
		}
		if !os.IsNotExist(err) || filepath.Dir(dir) == dir {
			return "", ""
		}
	}
}

func readGitPointer(path string) string {
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() > maxGitPointerBytes {
		return ""
	}
	file, err := openSnapshotFile(path)
	if err != nil {
		return ""
	}
	defer file.Close()
	current, err := file.Stat()
	if err != nil || !os.SameFile(info, current) {
		return ""
	}
	data, err := io.ReadAll(io.LimitReader(file, maxGitPointerBytes+1))
	if err != nil || len(data) > maxGitPointerBytes {
		return ""
	}
	return strings.TrimSpace(string(data))
}

func resolveGitPointer(base, value string) string {
	if filepath.IsAbs(value) {
		return filepath.Clean(value)
	}
	return filepath.Join(base, value)
}
