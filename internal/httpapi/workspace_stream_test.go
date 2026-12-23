package httpapi

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/threave-io/threave/internal/agents/fake"
	"github.com/threave-io/threave/internal/store"
)

func TestSessionFilesStream(t *testing.T) {
	repo := canonicalPath(t, t.TempDir())
	linked := filepath.Join(canonicalPath(t, t.TempDir()), "linked")
	runGit(t, repo, "init")
	if err := os.WriteFile(filepath.Join(repo, "tracked"), []byte("seed"), 0o644); err != nil {
		t.Fatal(err)
	}
	runGit(t, repo, "add", "tracked")
	runGit(t, repo, "-c", "user.name=Stream Test", "-c", "user.email=test@example.com", "commit", "-m", "seed")
	runGit(t, repo, "worktree", "add", "-b", "linked-test", linked)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	dbStore, _, _, handler := newIntegrationAPIWithWorkdir(t, ctx, linked, fake.New())
	session, err := dbStore.CreateSession(ctx, store.CreateSessionParams{
		Title: "Files Stream", AgentType: "fake",
	})
	if err != nil {
		t.Fatal(err)
	}
	path := "/api/sessions/" + session.ID + "/files"
	missing := get(handler, "/api/sessions/missing/files/stream")
	if missing.Code != http.StatusNotFound {
		t.Fatalf("missing session status = %d", missing.Code)
	}
	req := httptest.NewRequest(http.MethodGet, path+"/stream?after=100", nil).WithContext(ctx)
	req.Header.Set("Last-Event-ID", "100")
	writer := &workspaceStreamRecorder{
		header: make(http.Header),
		events: make(chan string, 4),
		done:   ctx.Done(),
	}
	finished := make(chan struct{})
	go func() {
		defer close(finished)
		handler.ServeHTTP(writer, req)
	}()
	defer func() {
		cancel()
		select {
		case <-finished:
		case <-time.After(5 * time.Second):
			t.Error("stream did not exit after cancellation")
		}
	}()

	writer.expect(t, "ready")
	if got := writer.header.Get("Content-Type"); got != "text/event-stream" {
		t.Fatalf("Content-Type = %q", got)
	}

	// This edit touches only shared metadata in the primary repository.
	runGit(t, repo, "branch", "another-branch")
	writer.expect(t, "changed")
	// This stages only the linked worktree's index.
	runGit(t, linked, "update-index", "--assume-unchanged", "tracked")
	writer.expect(t, "changed")
	runGit(t, linked, "update-index", "--no-assume-unchanged", "tracked")
	writer.expect(t, "changed")

	old := time.Now().Add(-time.Hour)
	if err := os.Chtimes(filepath.Join(linked, "tracked"), old, old); err != nil {
		t.Fatal(err)
	}
	writer.expect(t, "changed")
	for range 3 {
		response := get(handler, path)
		if response.Code != http.StatusOK {
			t.Fatalf("files listing status = %d", response.Code)
		}
	}
	select {
	case event := <-writer.events:
		t.Fatalf("listing files caused stream feedback: %q", event)
	case <-time.After(1100 * time.Millisecond):
	}
	if err := os.WriteFile(filepath.Join(linked, "note"), []byte("hello"), 0o644); err != nil {
		t.Fatal(err)
	}
	writer.expect(t, "changed")
}

type workspaceStreamRecorder struct {
	header http.Header
	body   bytes.Buffer
	events chan string
	done   <-chan struct{}
}

func (w *workspaceStreamRecorder) Header() http.Header {
	return w.header
}

func (w *workspaceStreamRecorder) WriteHeader(int) {}

func (w *workspaceStreamRecorder) Write(data []byte) (int, error) {
	return w.body.Write(data)
}

func (w *workspaceStreamRecorder) Flush() {
	frame := w.body.String()
	w.body.Reset()
	select {
	case w.events <- frame:
	case <-w.done:
	}
}

func (w *workspaceStreamRecorder) expect(t *testing.T, event string) {
	t.Helper()
	select {
	case frame := <-w.events:
		if want := "event: " + event + "\ndata: {}\n\n"; frame != want {
			t.Fatalf("SSE frame = %q, want %q", frame, want)
		}
	case <-time.After(5 * time.Second):
		t.Fatalf("timed out waiting for %q", event)
	}
}
