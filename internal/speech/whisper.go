package speech

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

const whisperTimeout = 5 * time.Minute

// Whisper transcribes Ogg audio locally using FFmpeg and whisper-cli.
// Model is the path to the small.en model.
type Whisper struct {
	FFmpeg, CLI, Model string
}

// Transcribe converts up to five minutes of Ogg audio to plain English text.
func (w Whisper) Transcribe(ctx context.Context, audio []byte) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, whisperTimeout)
	defer cancel()

	if err := ctx.Err(); err != nil {
		return "", fmt.Errorf("speech transcription: %w", err)
	}
	if w.FFmpeg == "" || w.CLI == "" || w.Model == "" {
		return "", errors.New("speech transcription is not configured")
	}
	if len(audio) == 0 {
		return "", errors.New("speech audio is empty")
	}

	dir, err := os.MkdirTemp("", "threave-speech-")
	if err != nil {
		return "", errors.New("could not create speech workspace")
	}
	defer os.RemoveAll(dir)

	wav := filepath.Join(dir, "audio.wav")
	output := filepath.Join(dir, "transcript")
	ffmpeg := exec.CommandContext(ctx, w.FFmpeg,
		"-nostdin", "-protocol_whitelist", "pipe", "-f", "ogg", "-i", "pipe:0",
		"-map", "0:a:0", "-t", "300", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav,
	)
	ffmpeg.Stdin = bytes.NewReader(audio)
	if err := runWhisperCommand(ctx, ffmpeg, "could not decode Ogg audio"); err != nil {
		return "", err
	}

	whisper := exec.CommandContext(ctx, w.CLI,
		"-m", w.Model, "-f", wav, "-l", "en", "-otxt", "-of", output,
	)
	if err := runWhisperCommand(ctx, whisper, "could not transcribe audio"); err != nil {
		return "", err
	}

	transcript, err := os.ReadFile(output + ".txt")
	if err != nil {
		return "", errors.New("could not read speech transcript")
	}
	return strings.TrimSpace(string(transcript)), nil
}

func runWhisperCommand(ctx context.Context, cmd *exec.Cmd, failure string) error {
	// Discard subprocess output. It can include private paths and transcript text.
	err := cmd.Run()
	if ctxErr := ctx.Err(); ctxErr != nil {
		return fmt.Errorf("speech transcription: %w", ctxErr)
	}
	if err != nil {
		return errors.New(failure)
	}
	return nil
}
