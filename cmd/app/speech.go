package main

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"

	"github.com/threave-io/threave/internal/speech"
)

func speechModel() (string, error) {
	dir, err := defaultDataDir(os.Getenv)
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "speech", speech.ModelName), nil
}

func localSpeech(path string) (speech.Whisper, error) {
	ffmpeg, err := exec.LookPath("ffmpeg")
	if err != nil {
		return speech.Whisper{}, err
	}
	cli, err := exec.LookPath("whisper-cli")
	if err != nil {
		return speech.Whisper{}, err
	}
	info, err := os.Stat(path)
	if err != nil {
		return speech.Whisper{}, err
	}
	if !info.Mode().IsRegular() || info.Size() != speech.ModelSize {
		return speech.Whisper{}, fmt.Errorf("invalid Whisper model at %s", path)
	}
	return speech.Whisper{FFmpeg: ffmpeg, CLI: cli, Model: path}, nil
}

func runSpeechCLI(ctx context.Context, args []string) error {
	if len(args) != 1 {
		return fmt.Errorf("usage: threave speech install|status|uninstall")
	}
	path, err := speechModel()
	if err != nil {
		return err
	}
	switch args[0] {
	case "install":
		fmt.Fprintln(os.Stderr, "Installing or verifying Whisper small.en (466 MiB)…")
		if err := speech.Install(ctx, path); err != nil {
			return err
		}
		fmt.Println("Model verified:", path)
	case "uninstall":
		if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
			return err
		}
		fmt.Println("Whisper small.en removed. Restart the service to disable voice intake.")
		return nil
	case "status":
	default:
		return fmt.Errorf("usage: threave speech install|status|uninstall")
	}
	w, err := localSpeech(path)
	if err != nil {
		return fmt.Errorf("voice transcription unavailable: %w (requires ffmpeg and whisper-cli on PATH and 'threave speech install')", err)
	}
	fmt.Printf("Local English transcription ready for service startup\nModel: %s\nFFmpeg: %s\nWhisper: %s\n", path, w.FFmpeg, w.CLI)
	return nil
}
