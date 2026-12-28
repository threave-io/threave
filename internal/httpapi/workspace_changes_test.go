package httpapi

import (
	"bytes"
	"context"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/threave-io/threave/internal/agents/fake"
	"github.com/threave-io/threave/internal/store"
)

func TestSessionFilesGitChangesScopedToWorkspace(t *testing.T) {
	repo := newChangesRepo(t)
	workspace := filepath.Join(repo, "projects", "web app")
	sibling := filepath.Join(repo, "projects", "web application")
	writeChangeFile(t, workspace, "src/edited.txt", "original")
	writeChangeFile(t, workspace, "deleted.txt", "removed")
	writeChangeFile(t, workspace, "old name.txt", "renamed")
	writeChangeFile(t, workspace, "outgoing.txt", "moved out")
	writeChangeFile(t, sibling, "source.txt", "moved in")
	runGit(t, repo, "add", ".")
	runGit(t, repo, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-m", "seed")
	files := sessionChangeFiles(t, workspace)

	writeChangeFile(t, sibling, "private.txt", "outside")
	clean := files("").GitSummary
	if clean == nil || clean.Branch != "changes-test" || clean.StatusUnavailable ||
		clean.Changes == nil || len(*clean.Changes) != 0 || clean.Added+clean.Modified+clean.Deleted != 0 {
		t.Fatalf("expected clean workspace despite sibling changes, got %#v", clean)
	}

	runGit(t, workspace, "mv", "old name.txt", "renamed file.txt")
	runGit(t, workspace, "mv", "outgoing.txt", "../web application/destination.txt")
	runGit(t, workspace, "mv", "../web application/source.txt", "incoming.txt")
	if err := os.Remove(filepath.Join(workspace, "deleted.txt")); err != nil {
		t.Fatal(err)
	}
	writeChangeFile(t, workspace, "src/edited.txt", "changed")
	writeChangeFile(t, workspace, " spaces ", "preserve")
	writeChangeFile(t, workspace, "new folder/nested/file.txt", "collapsed")
	runGit(t, repo, "config", "status.showUntrackedFiles", "all")
	if err := os.Symlink(sibling, filepath.Join(workspace, "link")); err != nil {
		t.Fatal(err)
	}

	want := []workspaceGitChangeResponse{
		{Path: " spaces ", Status: "untracked"},
		{Path: "deleted.txt", Status: "deleted"},
		{Path: "incoming.txt", Status: "added"},
		{Path: "link", Status: "untracked"},
		{Path: "new folder", Status: "untracked", Directory: true},
		{Path: "outgoing.txt", Status: "deleted"},
		{Path: "renamed file.txt", Status: "renamed"},
		{Path: "src/edited.txt", Status: "modified"},
	}
	root := files("")
	src := files("?path=src")
	for _, response := range []workspaceBrowseResponse{root, src} {
		summary := response.GitSummary
		if summary == nil || summary.Changes == nil || summary.StatusUnavailable || summary.ChangesTruncated ||
			summary.Added != 4 || summary.Modified != 2 || summary.Deleted != 2 {
			t.Fatalf("unexpected git summary for %q: %#v", response.Path, summary)
		}
		if !slices.Equal(*summary.Changes, want) {
			t.Fatalf("changes for %q = %#v, want %#v", response.Path, *summary.Changes, want)
		}
	}
	status := map[string]string{}
	for _, entry := range root.Entries {
		status[entry.Path] = entry.GitStatus
	}
	if _, exposed := status["link"]; exposed || status["src"] != "modified" ||
		status["new folder"] != "untracked" || status[" spaces "] != "untracked" {
		t.Fatalf("unexpected root listing: %#v", status)
	}
	if len(src.Entries) != 1 || src.Entries[0].Path != "src/edited.txt" || src.Entries[0].GitStatus != "modified" {
		t.Fatalf("unexpected nested listing: %#v", src.Entries)
	}
}

func TestSessionFilesGitChangesBounded(t *testing.T) {
	repo := newChangesRepo(t)
	files := sessionChangeFiles(t, repo)
	for i := 49; i >= 0; i-- {
		writeChangeFile(t, repo, fmt.Sprintf("item-%02d", i), "test")
	}
	for count := 50; count <= 51; count++ {
		if count == 51 {
			writeChangeFile(t, repo, "item-50", "overflow")
		}
		response := files("")
		summary := response.GitSummary
		if summary == nil || summary.Changes == nil || len(*summary.Changes) != 50 ||
			summary.ChangesTruncated != (count > 50) || summary.Added != count {
			t.Fatalf("unexpected summary for %d changes: %#v", count, summary)
		}
		for i, change := range *summary.Changes {
			if change.Path != fmt.Sprintf("item-%02d", i) || change.Status != "untracked" || change.Directory {
				t.Fatalf("unexpected change at %d: %#v", i, change)
			}
		}
		last := response.Entries[len(response.Entries)-1]
		if last.Path != fmt.Sprintf("item-%02d", count-1) || last.GitStatus != "untracked" {
			t.Fatalf("listing lost status beyond change limit: %#v", last)
		}
	}
}

func TestSessionFilesGitChangesUntrackedWorkspace(t *testing.T) {
	repo := newChangesRepo(t)
	workspace := filepath.Join(repo, "new workspace")
	writeChangeFile(t, workspace, "nested/file.txt", "collapsed")
	summary := sessionChangeFiles(t, workspace)("").GitSummary
	want := []workspaceGitChangeResponse{{Path: ".", Status: "untracked", Directory: true}}
	if summary == nil || summary.Changes == nil || !slices.Equal(*summary.Changes, want) || summary.Added != 1 {
		t.Fatalf("expected a single untracked workspace directory, got %#v", summary)
	}
}

func TestSessionFilesGitChangesUnavailable(t *testing.T) {
	repo := newChangesRepo(t)
	// A corrupt index breaks git status while leaving the branch readable.
	writeChangeFile(t, repo, ".git/index", "incomplete")
	summary := sessionChangeFiles(t, repo)("").GitSummary
	if summary == nil || summary.Branch != "changes-test" || !summary.StatusUnavailable || summary.Changes != nil {
		t.Fatalf("expected branch with unavailable status, got %#v", summary)
	}
	if summary := sessionChangeFiles(t, canonicalPath(t, t.TempDir()))("").GitSummary; summary != nil {
		t.Fatalf("expected no summary outside Git, got %#v", summary)
	}
}

func newChangesRepo(t *testing.T) string {
	t.Helper()
	t.Setenv("GIT_CONFIG_GLOBAL", os.DevNull)
	t.Setenv("GIT_CONFIG_NOSYSTEM", "1")
	repo := canonicalPath(t, t.TempDir())
	t.Setenv("GIT_CEILING_DIRECTORIES", filepath.Dir(repo))
	runGit(t, repo, "init")
	runGit(t, repo, "checkout", "-b", "changes-test")
	return repo
}

func writeChangeFile(t *testing.T, root, path, content string) {
	t.Helper()
	name := filepath.Join(root, path)
	if err := os.MkdirAll(filepath.Dir(name), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(name, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
}

func sessionChangeFiles(t *testing.T, workspace string) func(string) workspaceBrowseResponse {
	t.Helper()
	ctx := context.Background()
	db, _, _, handler := newIntegrationAPIWithWorkdir(t, ctx, workspace, fake.New())
	session, err := db.CreateSession(ctx, store.CreateSessionParams{
		Title: "Git changes", AgentType: "fake", WorkspacePath: workspace,
	})
	if err != nil {
		t.Fatal(err)
	}
	return func(query string) workspaceBrowseResponse {
		t.Helper()
		rec := get(handler, "/api/sessions/"+session.ID+"/files"+query)
		if rec.Code != http.StatusOK {
			t.Fatalf("list files: %d %s", rec.Code, rec.Body.String())
		}
		var response workspaceBrowseResponse
		decodeJSON(t, rec, &response)
		if summary := response.GitSummary; summary != nil && summary.StatusUnavailable && bytes.Contains(rec.Body.Bytes(), []byte(`"changes":`)) {
			t.Fatalf("unavailable status must omit changes: %s", rec.Body.String())
		}
		return response
	}
}

func TestSessionFilesRetainWorkspaceIdentityAcrossSymlinks(t *testing.T) {
	repo := newChangesRepo(t)
	alias := filepath.Join(t.TempDir(), "project")
	if err := os.Symlink(repo, alias); err != nil {
		t.Skipf("symlink unavailable: %v", err)
	}
	canonical, err := filepath.EvalSymlinks(repo)
	if err != nil {
		t.Fatal(err)
	}
	files := sessionChangeFiles(t, alias)("")
	if files.RootPath != canonical || files.SessionWorkspacePath != alias {
		t.Fatalf("workspace identity lost: root %q, session %q", files.RootPath, files.SessionWorkspacePath)
	}
}
