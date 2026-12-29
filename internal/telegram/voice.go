package telegram

import (
	"context"
	"errors"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"
)

const (
	maxVoiceBytes    = 10 << 20
	maxVoiceDuration = 5 * time.Minute
)

// Transcriber converts Telegram voice audio into prompt text.
type Transcriber interface {
	Transcribe(context.Context, []byte) (string, error)
}

// WithTranscriber configures voice transcription before the service starts.
// A nil transcriber disables voice transcription.
func (s *Service) WithTranscriber(t Transcriber) *Service {
	s.transcriber = t
	return s
}

type voiceMessage struct {
	FileID   string `json:"file_id"`
	FileSize int64  `json:"file_size"`
	Duration int64  `json:"duration"`
}

var (
	voicePathSegment = regexp.MustCompile(`^[A-Za-z0-9_.-]+$`)
	errVoiceDownload = errors.New("Telegram voice download failed")
)

func (w *worker) transcribeVoice(ctx context.Context, voice voiceMessage) (text, notice string) {
	if w.transcriber == nil {
		return "", "Voice transcription is unavailable. Send a text message instead."
	}
	if voice.FileSize > maxVoiceBytes || voice.Duration > int64(maxVoiceDuration/time.Second) {
		return "", "Voice messages must be 10 MiB or smaller and no longer than 5 minutes."
	}
	ctx, cancel := context.WithTimeout(ctx, maxVoiceDuration)
	defer cancel()
	audio, err := w.downloadVoice(ctx, voice)
	if err != nil {
		return "", "Could not download the voice message. Send a text message instead."
	}
	transcript, err := w.transcriber.Transcribe(ctx, audio)
	if err != nil || ctx.Err() != nil {
		return "", "Could not transcribe the voice message. Send a text message instead."
	}
	if transcript = strings.TrimSpace(transcript); transcript == "" {
		return "", "The voice message had no text to send. Send a text message instead."
	}
	return transcript, ""
}

func (b bot) downloadVoice(ctx context.Context, voice voiceMessage) ([]byte, error) {
	if strings.TrimSpace(voice.FileID) == "" || voice.FileSize < 0 || voice.Duration < 0 {
		return nil, errVoiceDownload
	}
	var file struct {
		Path string `json:"file_path"`
		Size int64  `json:"file_size"`
	}
	if err := b.call(ctx, "getFile", fields{"file_id": voice.FileID}, &file); err != nil || file.Size < 0 || file.Size > maxVoiceBytes {
		return nil, errVoiceDownload
	}
	// Only use relative Telegram file paths. Reject URL escapes and dot segments
	// before adding the path to the configured bot endpoint.
	for _, segment := range strings.Split(file.Path, "/") {
		if !voicePathSegment.MatchString(segment) || segment == "." || segment == ".." {
			return nil, errVoiceDownload
		}
	}
	botPath := strings.LastIndex(b.base, "/bot")
	if botPath < 0 {
		return nil, errVoiceDownload
	}
	fileURL := b.base[:botPath] + "/file" + b.base[botPath:] + file.Path
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, fileURL, nil)
	if err != nil {
		return nil, errVoiceDownload
	}
	res, err := client.Do(req)
	if err != nil {
		return nil, errVoiceDownload
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK || res.ContentLength > maxVoiceBytes {
		return nil, errVoiceDownload
	}
	audio, err := io.ReadAll(io.LimitReader(res.Body, maxVoiceBytes+1))
	if err != nil || len(audio) == 0 || len(audio) > maxVoiceBytes {
		return nil, errVoiceDownload
	}
	return audio, nil
}
