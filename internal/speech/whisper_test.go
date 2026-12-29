package speech

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"
)

func TestWhisperTranscribe(t *testing.T) {
	w := Whisper{
		FFmpeg: speechTestCommand(t, `
[ "$#" -eq 18 ]
[ "$1 $2 $3 $4 $5 $6 $7" = '-nostdin -protocol_whitelist pipe -f ogg -i pipe:0' ]
shift 7
[ "$1 $2 $3 $4 $5 $6 $7 $8 $9 ${10}" = '-map 0:a:0 -t 300 -ac 1 -ar 16000 -c:a pcm_s16le' ]
[ "$(cat)" = 'OggS test audio' ]
printf 'test wav' > "${11}"
`),
		CLI: speechTestCommand(t, `
[ "$#" -eq 9 ]
[ "$1" = '-m' ]
[ "$2" = 'models/ggml-small.en.bin' ]
[ "$3" = '-f' ]
[ "$(cat "$4")" = 'test wav' ]
[ "$5 $6 $7 $8" = '-l en -otxt -of' ]
[ "$(ls -ld "${9%/*}" | cut -c 1-10)" = 'drwx------' ]
printf '  Hello world.\nSecond line. \n' > "$9.txt"
printf 'diagnostic on stdout'
`),
		Model: "models/ggml-small.en.bin",
	}
	workspace := t.TempDir()
	t.Setenv("TMPDIR", workspace)

	got, err := w.Transcribe(context.Background(), []byte("OggS test audio"))
	if err != nil || got != "Hello world.\nSecond line." {
		t.Fatalf("Transcribe() = %q, %v", got, err)
	}
	assertSpeechWorkspaceEmpty(t, workspace)
}

func TestWhisperSafeErrors(t *testing.T) {
	for _, tc := range []struct {
		name       string
		ffmpeg     string
		whisperCLI string
		want       string
	}{
		{
			name:       "decode failure",
			ffmpeg:     "printf 'private path' >&2; exit 1",
			whisperCLI: "exit 0",
			want:       "could not decode Ogg audio",
		},
		{
			name:       "transcription failure",
			ffmpeg:     "exit 0",
			whisperCLI: "printf 'private transcript' >&2; exit 1",
			want:       "could not transcribe audio",
		},
		{
			name:       "missing transcript",
			ffmpeg:     "exit 0",
			whisperCLI: "exit 0",
			want:       "could not read speech transcript",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			workspace := t.TempDir()
			t.Setenv("TMPDIR", workspace)
			w := Whisper{
				FFmpeg: speechTestCommand(t, tc.ffmpeg),
				CLI:    speechTestCommand(t, tc.whisperCLI),
				Model:  "ggml-small.en.bin",
			}
			got, err := w.Transcribe(context.Background(), []byte("OggS test audio"))
			if got != "" || err == nil || err.Error() != tc.want {
				t.Fatalf("Transcribe() = %q, %v; want empty text and %q", got, err, tc.want)
			}
			assertSpeechWorkspaceEmpty(t, workspace)
		})
	}
}

func TestWhisperDeadline(t *testing.T) {
	w := Whisper{
		FFmpeg: speechTestCommand(t, "exec sleep 30"),
		CLI:    speechTestCommand(t, "exit 0"),
		Model:  "ggml-small.en.bin",
	}
	workspace := t.TempDir()
	t.Setenv("TMPDIR", workspace)
	ctx, cancel := context.WithTimeout(context.Background(), 250*time.Millisecond)
	defer cancel()

	got, err := w.Transcribe(ctx, []byte("OggS test audio"))
	if got != "" || !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("Transcribe() = %q, %v; want empty text and deadline exceeded", got, err)
	}
	assertSpeechWorkspaceEmpty(t, workspace)
}

func speechTestCommand(t *testing.T, body string) string {
	if runtime.GOOS == "windows" {
		t.Skip("fixture requires a POSIX shell")
	}
	t.Helper()
	path := filepath.Join(t.TempDir(), "fake tool")
	if err := os.WriteFile(path, []byte("#!/bin/sh\nset -eu\n"+body+"\n"), 0700); err != nil {
		t.Fatal(err)
	}
	return path
}

func assertSpeechWorkspaceEmpty(t *testing.T, path string) {
	t.Helper()
	entries, err := os.ReadDir(path)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 0 {
		t.Fatalf("speech workspace still contains %v", entries)
	}
}
