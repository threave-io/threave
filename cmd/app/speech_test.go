package main

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestSpeechCLI(t *testing.T) {
	home := t.TempDir()
	for _, key := range []string{"HOME", "USERPROFILE", "APPDATA", "XDG_DATA_HOME"} {
		t.Setenv(key, home)
	}
	path, err := speechModel()
	if err != nil {
		t.Fatal(err)
	}
	rel, err := filepath.Rel(home, path)
	if err != nil || !filepath.IsLocal(rel) {
		t.Fatalf("unexpected model path %q", path)
	}
	ctx := context.Background()
	for _, args := range [][]string{nil, {"unknown"}, {"install", "extra"}, {"status"}} {
		if err := runSpeechCLI(ctx, args); err == nil {
			t.Fatalf("unexpected success: %v", args)
		}
	}
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("incomplete"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := runSpeechCLI(ctx, []string{"uninstall"}); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Fatalf("expected model removed, got %v", err)
	}
}
