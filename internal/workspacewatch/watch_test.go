package workspacewatch

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestWorkspaceWatchSharesRootAndCoalesces(t *testing.T) {
	root := t.TempDir()
	var manager Manager
	firstReady, first, releaseFirst := manager.Subscribe(root)
	defer releaseFirst()
	secondReady, second, releaseSecond := manager.Subscribe(root)
	defer releaseSecond()
	if firstReady != secondReady {
		t.Fatal("subscribers have different baselines")
	}
	awaitSignal(t, firstReady)

	newDir := filepath.Join(root, "new", "nested")
	if err := os.MkdirAll(newDir, 0o755); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(newDir, "note")
	writeTestFile(t, file, "before")
	awaitSignal(t, first)

	// Leave the second subscription unread across multiple changes.
	writeTestFile(t, file, "after editing")
	awaitSignal(t, first)
	renamed := file + ".renamed"
	if err := os.Rename(file, renamed); err != nil {
		t.Fatal(err)
	}
	awaitSignal(t, first)
	if err := os.RemoveAll(filepath.Join(root, "new")); err != nil {
		t.Fatal(err)
	}
	awaitSignal(t, first)
	awaitSignal(t, second)
	select {
	case <-second:
		t.Fatal("slow subscriber queued more than one change")
	default:
	}

	releaseFirst()
	manager.mu.Lock()
	remaining := len(manager.roots[root].subscribers)
	manager.mu.Unlock()
	if remaining != 1 {
		t.Fatalf("remaining subscribers = %d", remaining)
	}
	releaseSecond()
	manager.mu.Lock()
	active := len(manager.roots)
	manager.mu.Unlock()
	if active != 0 {
		t.Fatalf("remaining watchers = %d", active)
	}

	ready, updates, release := manager.Subscribe(root)
	defer release()
	if ready == firstReady {
		t.Fatal("new subscriber reused a released watch")
	}
	awaitSignal(t, ready)
	select {
	case <-updates:
		t.Fatal("new subscription replayed changes")
	case <-time.After(2 * scanInterval):
	}
}

func TestWorkspaceWatchSnapshotBoundsAndIgnoresNoise(t *testing.T) {
	root := t.TempDir()
	noise := filepath.Join(root, "node_modules")
	if err := os.Mkdir(noise, 0o755); err != nil {
		t.Fatal(err)
	}
	outside := t.TempDir()
	if err := os.Symlink(outside, filepath.Join(root, "link")); err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	before := takeSnapshot(ctx, root)
	if !before.partial() {
		t.Fatal("skipped subtrees need periodic revalidation")
	}
	writeTestFile(t, filepath.Join(noise, "generated"), "noise")
	writeTestFile(t, filepath.Join(outside, "secret"), "elsewhere")
	if !before.equal(takeSnapshot(ctx, root)) {
		t.Fatal("snapshot changed after edits in a skipped or symlinked directory")
	}

	for i := range 10 {
		writeTestFile(t, filepath.Join(root, fmt.Sprintf("file%d", i)), "")
	}
	budget := 4
	bounded := make(snapshot)
	bounded.scanTree(ctx, root, &budget, nil, skipWorkspaceDirectory)
	if !bounded.partial() || budget != 0 || len(bounded) > 5 || !bounded[root].trackDirModTime {
		t.Fatalf("scan did not honor budget, remaining = %d, entries = %d", budget, len(bounded))
	}
}

func awaitSignal(t *testing.T, signal <-chan struct{}) {
	t.Helper()
	select {
	case <-signal:
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for watcher")
	}
}

func writeTestFile(t *testing.T, path string, content string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}
