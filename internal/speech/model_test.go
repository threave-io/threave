package speech

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSaveModel(t *testing.T) {
	const digest = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
	dir := t.TempDir()
	path := filepath.Join(dir, ModelName)
	for _, input := range []string{"ab", "abd", "abcd"} {
		if err := saveModel(path, strings.NewReader(input), 3, digest); err == nil {
			t.Fatalf("accepted %q", input)
		}
		if entries, err := os.ReadDir(dir); err != nil || len(entries) != 0 {
			t.Fatalf("incomplete download left files: %v %v", entries, err)
		}
	}
	if err := saveModel(path, strings.NewReader("abc"), 3, digest); err != nil {
		t.Fatal(err)
	}
	if data, err := os.ReadFile(path); err != nil || string(data) != "abc" {
		t.Fatalf("saved %q: %v", data, err)
	}
	if err := Install(context.Background(), path); err == nil {
		t.Fatal("accepted invalid existing model")
	}
}
