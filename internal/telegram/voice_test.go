package telegram

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/threave-io/threave/internal/session"
	"github.com/threave-io/threave/internal/store"
)

type transcribeFunc func(context.Context, []byte) (string, error)

func (f transcribeFunc) Transcribe(ctx context.Context, audio []byte) (string, error) {
	return f(ctx, audio)
}

func voiceUpdate(id int64, overrides fields) fields {
	message := fields{
		"from": fields{"id": 9}, "chat": fields{"id": 9, "type": "private"},
		"date": 100, "voice": fields{"file_id": "voice-id", "duration": 5},
	}
	for key, value := range overrides {
		message[key] = value
	}
	return fields{"update_id": id, "message": message}
}

func TestVoicePollQueuesLiteralTranscriptAfterAuthorization(t *testing.T) {
	ctx, db, binding, _ := outboxFixture(t)
	var callsMu sync.Mutex
	var calls []string
	var audioCalls int
	w := outboxWorker(t, ctx, db, binding, func(rw http.ResponseWriter, r *http.Request) {
		callsMu.Lock()
		calls = append(calls, r.URL.Path)
		callsMu.Unlock()
		switch r.URL.Path {
		case "/botPRIVATE/getUpdates":
			var request struct{ Offset int64 }
			if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
				t.Error(err)
			}
			if request.Offset == 0 {
				botResult(rw, []fields{
					voiceUpdate(1, fields{"from": fields{"id": 8}}),
					voiceUpdate(2, fields{"from": fields{"id": 9, "is_bot": true}}),
					voiceUpdate(3, fields{"chat": fields{"id": 9, "type": "group"}}),
					voiceUpdate(4, fields{"chat": fields{"id": 8, "type": "private"}}),
					voiceUpdate(5, fields{"forward_origin": fields{"type": "user"}}),
					voiceUpdate(6, fields{"date": 89}),
					voiceUpdate(7, nil), voiceUpdate(8, nil),
					voiceUpdate(9, fields{"voice": nil, "text": "typed next"}),
				})
			} else {
				if request.Offset != 10 {
					t.Errorf("poll offset = %d, want 10", request.Offset)
				}
				rw.WriteHeader(http.StatusConflict)
			}
		case "/botPRIVATE/getFile":
			var request map[string]string
			if err := json.NewDecoder(r.Body).Decode(&request); err != nil || r.Method != http.MethodPost || request["file_id"] != "voice-id" {
				t.Errorf("unexpected getFile request: %s %v, %v", r.Method, request, err)
			}
			botResult(rw, fields{"file_path": "voice/file_1.oga", "file_size": 8})
		case "/file/botPRIVATE/voice/file_1.oga":
			if r.Method != http.MethodGet {
				t.Errorf("download method = %s", r.Method)
			}
			_, _ = io.WriteString(rw, "OggSdata")
		default:
			t.Errorf("unexpected path %q", r.URL.Path)
			rw.WriteHeader(http.StatusNotFound)
		}
	})
	w.runs = session.NewManager()
	w.status.Since = 90
	w.WithTranscriber(transcribeFunc(func(ctx context.Context, audio []byte) (string, error) {
		deadline, ok := ctx.Deadline()
		if !ok || time.Until(deadline) <= 0 || time.Until(deadline) > 5*time.Minute || string(audio) != "OggSdata" {
			t.Errorf("unexpected transcription input %q or deadline %v", audio, deadline)
		}
		audioCalls++
		if audioCalls == 1 {
			return "  /cancel  ", nil
		}
		return "/start pairing-code", nil
	}))
	var messages []store.QueuedMessage
	w.Dispatch = func(q store.QueuedMessage) error {
		messages = append(messages, q)
		return nil
	}
	stopVoicePoll(t, ctx, w, 10)
	callsMu.Lock()
	defer callsMu.Unlock()
	if len(calls) != 6 || audioCalls != 2 || len(messages) != 3 {
		t.Fatalf("calls = %v, transcriptions = %d, messages = %+v", calls, audioCalls, messages)
	}
	for i, want := range []string{"/cancel", "/start pairing-code", "typed next"} {
		if d := messages[i].VoiceDurationSeconds; (i < 2 && (d == nil || *d != 5)) || (i == 2 && d != nil) {
			t.Fatalf("wrong voice metadata on message %d", i)
		}
		if q := messages[i]; q.Content != want || q.Seq != int64(i+1) || q.SourceKind != "telegram" || q.SourceID != binding.ID {
			t.Errorf("unexpected queue message %+v, want %q", q, want)
		}
	}
}

func stopVoicePoll(t *testing.T, ctx context.Context, w *worker, offset int64) {
	t.Helper()
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	if err := w.poll(ctx); !sendRejected(err) {
		t.Fatalf("poll did not stop at the deliberate conflict: %v", err)
	}
	bindings, err := w.db.TelegramBindings(ctx, w.binding.SessionID)
	if err != nil || len(bindings) != 1 || bindings[0].Offset != offset {
		t.Fatalf("unexpected saved offset: %v, %v", bindings, err)
	}
}

func TestVoicePollPersistsSanitizedFailureAndAdvances(t *testing.T) {
	const unavailable = "Voice transcription is unavailable. Send a text message instead."
	const tooLarge = "Voice messages must be 10 MiB or smaller and no longer than 5 minutes."
	const downloadFailed = "Could not download the voice message. Send a text message instead."
	const transcriptionFailed = "Could not transcribe the voice message. Send a text message instead."
	const empty = "The voice message had no text to send. Send a text message instead."
	for _, tc := range []struct {
		name   string
		notice string
		calls  string
	}{
		{"unavailable", unavailable, ""},
		{"size", tooLarge, ""},
		{"duration", tooLarge, ""},
		{"getFile failure", downloadFailed, "lookup"},
		{"absolute path", downloadFailed, "lookup"},
		{"dot segment", downloadFailed, "lookup"},
		{"encoded traversal", downloadFailed, "lookup"},
		{"getFile size", downloadFailed, "lookup"},
		{"redirect", downloadFailed, "lookup download"},
		{"stream too large", downloadFailed, "lookup download"},
		{"transcriber failure", transcriptionFailed, "lookup download transcribe"},
		{"empty transcript", empty, "lookup download transcribe"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, db, binding, _ := outboxFixture(t)
			voice := fields{"file_id": "voice-id", "duration": 5}
			switch tc.name {
			case "size":
				voice["file_size"] = maxVoiceBytes + 1
			case "duration":
				voice["duration"] = 301
			}
			var calls []string
			var callsMu sync.Mutex
			record := func(call string) {
				callsMu.Lock()
				defer callsMu.Unlock()
				calls = append(calls, call)
			}
			w := outboxWorker(t, ctx, db, binding, func(rw http.ResponseWriter, r *http.Request) {
				switch r.URL.Path {
				case "/botPRIVATE/getUpdates":
					var req struct{ Offset int64 }
					if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
						t.Error(err)
					}
					if req.Offset == 0 {
						botResult(rw, []fields{
							voiceUpdate(1, fields{"voice": voice}),
							voiceUpdate(2, fields{"voice": nil, "text": "next prompt"}),
						})
					} else {
						rw.WriteHeader(http.StatusConflict)
					}
				case "/botPRIVATE/getFile":
					record("lookup")
					file := fields{"file_path": "voice/note.oga"}
					switch tc.name {
					case "getFile failure":
						rw.WriteHeader(http.StatusTooManyRequests)
						_, _ = io.WriteString(rw, "secret token and file path")
						return
					case "absolute path":
						file["file_path"] = "https://example.invalid/note.oga"
					case "dot segment":
						file["file_path"] = "voice/../note.oga"
					case "encoded traversal":
						file["file_path"] = "voice/%2e%2e/note.oga"
					case "getFile size":
						file["file_size"] = maxVoiceBytes + 1
					}
					botResult(rw, file)
				case "/file/botPRIVATE/voice/note.oga":
					record("download")
					switch tc.name {
					case "redirect":
						http.Redirect(rw, r, "/unexpected", http.StatusFound)
					case "stream too large":
						rw.(http.Flusher).Flush()
						_, _ = io.CopyN(rw, strings.NewReader(strings.Repeat("x", maxVoiceBytes+1)), maxVoiceBytes+1)
					default:
						_, _ = io.WriteString(rw, "OggSdata")
					}
				default:
					t.Errorf("unexpected path %q", r.URL.Path)
					rw.WriteHeader(http.StatusNotFound)
				}
			})
			w.runs = session.NewManager()
			var dispatched []string
			w.Dispatch = func(q store.QueuedMessage) error {
				dispatched = append(dispatched, q.Content)
				return nil
			}
			if tc.name != "unavailable" {
				w.WithTranscriber(transcribeFunc(func(context.Context, []byte) (string, error) {
					record("transcribe")
					if tc.name == "empty transcript" {
						return " \n ", nil
					}
					return "secret transcript", errors.New("secret provider token")
				}))
			}
			stopVoicePoll(t, ctx, w, 3)
			callsMu.Lock()
			got := strings.Join(calls, " ")
			callsMu.Unlock()
			if got != tc.calls {
				t.Errorf("calls = %q, want %q", got, tc.calls)
			}
			if len(dispatched) != 1 || dispatched[0] != "next prompt" {
				t.Errorf("unexpected dispatched messages %v", dispatched)
			}
			item, _, err := db.ClaimTelegramDelivery(ctx, binding.ID, time.Now())
			if err != nil || item.ID == 0 || item.Text != tc.notice {
				t.Errorf("unexpected durable notice: %+v, %v", item, err)
			}
		})
	}
}
