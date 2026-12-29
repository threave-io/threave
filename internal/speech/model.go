package speech

import (
	"context"
	"crypto/sha256"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"time"
)

const ModelName = "ggml-small.en.bin"
const ModelSize = 487614201
const modelSHA = "c6138d6d58ecc8322097e0f987c32f1be8bb0a18532a3f88f734d1bbf9c41e5d"

func Install(ctx context.Context, path string) error {
	if f, err := os.Open(path); err == nil {
		defer f.Close()
		if err := verify(io.Discard, f, ModelSize, modelSHA); err != nil {
			return fmt.Errorf("existing model failed verification, move it aside before installing: %w", err)
		}
		return nil
	} else if !os.IsNotExist(err) {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Minute)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/"+ModelName, nil)
	if err != nil {
		return err
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("model download: %s", resp.Status)
	}
	return saveModel(path, resp.Body, ModelSize, modelSHA)
}

func saveModel(path string, src io.Reader, size int64, digest string) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	f, err := os.CreateTemp(dir, ".download-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	err = verify(f, src, size, digest)
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(f.Name(), path)
}

func verify(dst io.Writer, src io.Reader, size int64, digest string) error {
	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(dst, h), io.LimitReader(src, size+1))
	if err != nil {
		return err
	}
	if n != size || fmt.Sprintf("%x", h.Sum(nil)) != digest {
		return fmt.Errorf("unexpected model size or SHA-256 checksum")
	}
	return nil
}
