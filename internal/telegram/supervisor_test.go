package telegram

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/threave-io/threave/internal/events"
	"github.com/threave-io/threave/internal/session"
	"github.com/threave-io/threave/internal/store"
)

type supervisorFixture struct {
	*Service
	sessionID string
	since     int64
	received  chan store.QueuedMessage
}

func newSupervisorFixture(t *testing.T, handler func(http.ResponseWriter, *http.Request) bool) *supervisorFixture {
	t.Helper()
	dir := t.TempDir()
	ctx, cancel := context.WithCancel(context.Background())
	db, err := store.Open(ctx, filepath.Join(dir, "db"))
	if err != nil {
		cancel()
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	t.Cleanup(cancel)
	stream, err := events.NewService(db)
	if err != nil {
		t.Fatal(err)
	}
	sess, err := db.CreateSession(ctx, store.CreateSessionParams{Title: "Telegram supervisor", AgentType: "fake"})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "demo.json"), []byte(`{"token":"1:private","sender_id":9}`), 0600); err != nil {
		t.Fatal(err)
	}
	since := time.Now().Add(-time.Hour).Unix()
	raw, err := json.Marshal(Status{State: "connected", Name: "demo", Sender: 9, Since: since})
	if err != nil {
		t.Fatal(err)
	}
	b := store.TelegramBinding{ID: "binding", SessionID: sess.ID, BotID: 1, Config: raw}
	if err := db.CreateTelegramBinding(ctx, b); err != nil {
		t.Fatal(err)
	}
	if err := db.AdvanceTelegramUpdate(ctx, b.ID, 11); err != nil {
		t.Fatal(err)
	}
	if err := db.TelegramCursor(ctx, b.ID, 77, "prior-run"); err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if handler(w, r) {
			return
		}
		switch filepath.Base(r.URL.Path) {
		case "getMe":
			botResult(w, fields{"id": 1, "username": "demo_bot", "is_bot": true})
		case "getWebhookInfo":
			botResult(w, fields{"url": ""})
		case "getUpdates":
			// Consume the request so the server observes client cancellation.
			_ = json.NewDecoder(r.Body).Decode(&fields{})
			<-r.Context().Done()
		default:
			t.Errorf("unexpected Telegram request %s", filepath.Base(r.URL.Path))
			w.WriteHeader(http.StatusBadRequest)
		}
	}))
	s := New(ctx, db, stream, session.NewManager())
	s.dir, s.endpoint = dir, server.URL
	received := make(chan store.QueuedMessage, 5)
	s.Dispatch = func(q store.QueuedMessage) error {
		received <- q
		return nil
	}
	t.Cleanup(func() {
		cancel()
		for _, w := range s.workers {
			<-w.done
		}
		server.Close()
	})
	return &supervisorFixture{Service: s, sessionID: sess.ID, since: since, received: received}
}

func botResult(w http.ResponseWriter, result any) {
	_ = json.NewEncoder(w).Encode(fields{"ok": true, "result": result})
}

func botUpdate(w http.ResponseWriter, id int64) {
	botResult(w, []fields{{
		"update_id": id,
		"message": fields{
			"from": fields{"id": 9}, "chat": fields{"id": 9, "type": "private"},
			"date": time.Now().Add(-time.Minute).Unix(), "text": fmt.Sprintf("message %d", id),
		},
	}})
}

func (f *supervisorFixture) manage(t *testing.T, action string) Status {
	t.Helper()
	st, err := f.Manage(f.ctx, f.sessionID, action, "")
	if err != nil {
		t.Fatal(err)
	}
	return st
}

func (f *supervisorFixture) waitForStatus(t *testing.T, predicate func(Status) bool) Status {
	t.Helper()
	for deadline := time.Now().Add(5 * time.Second); ; {
		st := f.manage(t, "")
		if predicate(st) {
			return st
		}
		if time.Now().After(deadline) {
			t.Fatalf("unexpected status: %+v", st)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func (f *supervisorFixture) expectMessage(t *testing.T, id int64) {
	t.Helper()
	select {
	case q := <-f.received:
		if want := fmt.Sprintf("message %d", id); q.Content != want {
			t.Fatalf("received %q, want %q", q.Content, want)
		}
	case <-time.After(5 * time.Second):
		t.Fatalf("message %d did not arrive", id)
	}
}

func (f *supervisorFixture) checkpoint(t *testing.T, offset int64, state string) {
	t.Helper()
	bindings, err := f.db.TelegramBindings(f.ctx, f.sessionID)
	if err != nil || len(bindings) != 1 {
		t.Fatal(bindings, err)
	}
	b := bindings[0]
	var st Status
	if err := json.Unmarshal(b.Config, &st); err != nil {
		t.Fatal(err)
	}
	if b.Offset != offset || b.Cursor != 77 || b.RunID != "prior-run" || st.State != state || st.Since != f.since || st.NextRetry != 0 {
		t.Fatalf("unexpected checkpoint: offset=%d cursor=%d run=%q status=%+v", b.Offset, b.Cursor, b.RunID, st)
	}
}

func TestSupervisorRetriesStartupAndPollingInPlace(t *testing.T) {
	var opens, polls atomic.Int32
	f := newSupervisorFixture(t, func(w http.ResponseWriter, r *http.Request) bool {
		switch filepath.Base(r.URL.Path) {
		case "getMe":
			if opens.Add(1) == 1 {
				w.WriteHeader(http.StatusServiceUnavailable)
				return true
			}
		case "getUpdates":
			var req struct{ Offset int64 }
			if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
				t.Error(err)
			}
			n := polls.Add(1)
			wantOffsets := []int64{12, 13, 13}
			if n <= int32(len(wantOffsets)) && req.Offset != wantOffsets[n-1] {
				t.Errorf("poll %d offset %d, want %d", n, req.Offset, wantOffsets[n-1])
			}
			switch n {
			case 1:
				botUpdate(w, 12)
			case 2:
				w.WriteHeader(http.StatusBadGateway)
			case 3:
				botUpdate(w, 13)
			default:
				<-r.Context().Done()
			}
			return true
		}
		return false
	})
	if err := f.Start(); err != nil {
		t.Fatal(err)
	}
	waiting := func(st Status) bool { return st.State == "reconnecting" && st.NextRetry > 0 && st.Error != "" }
	f.waitForStatus(t, waiting)
	f.checkpoint(t, 12, "connected")
	// Start is idempotent while the current worker is recovering.
	if err := f.Start(); err != nil {
		t.Fatal(err)
	}
	f.expectMessage(t, 12)
	f.waitForStatus(t, waiting)
	f.checkpoint(t, 13, "connected")
	f.manage(t, "retry")
	f.expectMessage(t, 13)
	st := f.waitForStatus(t, func(st Status) bool { return st.State == "connected" && st.LastReceived > 0 })
	if st.Error != "" || st.NextRetry != 0 || st.LastPoll < st.LastReceived || opens.Load() != 2 {
		t.Fatalf("unexpected recovery status %+v or startup count %d", st, opens.Load())
	}
	f.checkpoint(t, 14, "connected")
}

func TestSupervisorRetryRespectsFloodWaitAndDisconnectCancels(t *testing.T) {
	polled := make(chan time.Time, 3)
	f := newSupervisorFixture(t, func(w http.ResponseWriter, r *http.Request) bool {
		if filepath.Base(r.URL.Path) != "getUpdates" {
			return false
		}
		polled <- time.Now()
		w.WriteHeader(http.StatusTooManyRequests)
		_ = json.NewEncoder(w).Encode(fields{"ok": false, "parameters": fields{"retry_after": 1}})
		return true
	})
	if err := f.Start(); err != nil {
		t.Fatal(err)
	}
	flooding := func(st Status) bool { return st.State == "reconnecting" && st.NextRetry > 0 }
	first := f.waitForStatus(t, flooding)
	at := <-polled
	if st := f.manage(t, "retry"); st.NextRetry != first.NextRetry {
		t.Fatalf("retry changed a flood deadline: %+v", st)
	}
	select {
	case next := <-polled:
		if next.Sub(at) < time.Second {
			t.Fatalf("retried after %s during flood wait", next.Sub(at))
		}
	case <-time.After(3 * time.Second):
		t.Fatal("poller did not resume after flood wait")
	}
	f.waitForStatus(t, flooding)
	if st := f.manage(t, "disconnect"); st.State != "disconnected" {
		t.Fatal(st)
	}
	select {
	case at := <-polled:
		t.Fatalf("unexpected poll after disconnect at %s", at)
	default:
	}
}

func TestSupervisorPermanentErrorsPreserveCheckpointAcrossResume(t *testing.T) {
	var opens, polls atomic.Int32
	f := newSupervisorFixture(t, func(w http.ResponseWriter, r *http.Request) bool {
		switch filepath.Base(r.URL.Path) {
		case "getMe":
			if opens.Add(1) == 2 {
				w.WriteHeader(http.StatusUnauthorized)
				return true
			}
		case "getUpdates":
			switch polls.Add(1) {
			case 1:
				w.WriteHeader(http.StatusConflict)
				return true
			case 2:
				botUpdate(w, 12)
				return true
			}
		}
		return false
	})
	if err := f.Start(); err != nil {
		t.Fatal(err)
	}
	// Joining the failed worker also verifies that child teardown did not
	// replace the Telegram conflict with a cancellation or database error.
	<-f.workers["binding"].done
	st := f.manage(t, "")
	if st.State != "failed" || !strings.Contains(st.Error, "Another poller") || st.NextRetry != 0 {
		t.Fatal(st)
	}
	f.checkpoint(t, 12, "failed")
	f.manage(t, "resume")
	<-f.workers["binding"].done
	st = f.manage(t, "")
	if st.State != "failed" || !strings.Contains(st.Error, "credentials") || st.NextRetry != 0 {
		t.Fatal(st)
	}
	f.checkpoint(t, 12, "failed")
	f.manage(t, "resume")
	f.expectMessage(t, 12)
	f.checkpoint(t, 13, "connected")
}

func TestSupervisorPausesArchivedSessionDuringStartupFloodWait(t *testing.T) {
	var calls atomic.Int32
	f := newSupervisorFixture(t, func(w http.ResponseWriter, r *http.Request) bool {
		calls.Add(1)
		w.Header().Set("Retry-After", "60")
		w.WriteHeader(http.StatusTooManyRequests)
		return true
	})
	if err := f.Start(); err != nil {
		t.Fatal(err)
	}
	f.waitForStatus(t, func(st Status) bool { return st.NextRetry > 0 })
	if _, err := f.db.ArchiveSession(f.ctx, store.ArchiveSessionParams{ID: f.sessionID}); err != nil {
		t.Fatal(err)
	}
	st := f.waitForStatus(t, func(st Status) bool { return st.State == "paused" })
	if st.Error != archived.Error() || st.NextRetry != 0 || calls.Load() != 1 {
		t.Fatalf("unexpected archive status %+v or %d requests", st, calls.Load())
	}
}

func TestTelegramRetryClassification(t *testing.T) {
	cases := []struct {
		name       string
		status     int
		body       string
		retry      bool
		safeSend   bool
		rejected   bool
		exactDelay time.Duration
	}{
		{name: "unauthorized", status: 401, rejected: true},
		{name: "conflict", status: 409, rejected: true},
		{name: "timeout", status: 408, retry: true},
		{name: "unconfirmed", status: 503, body: `{"ok":false,"error_code":429}`, retry: true},
		{name: "malformed success", status: 200, body: `{"error_code":429}`, retry: true},
		{name: "flood", status: 429, body: `{"ok":false,"parameters":{"retry_after":45}}`, retry: true, safeSend: true, exactDelay: 45 * time.Second},
		{name: "envelope flood", status: 200, body: `{"ok":false,"error_code":429,"parameters":{"retry_after":10}}`, retry: true, safeSend: true, exactDelay: 10 * time.Second},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.WriteHeader(tc.status)
				_, _ = w.Write([]byte(tc.body))
			}))
			defer server.Close()
			err := (bot{server.URL + "/secret/"}).call(context.Background(), "sendMessage", fields{}, nil)
			delay, retry := retryDelay(err, 100)
			if err == nil || strings.Contains(err.Error(), "secret") || retry != tc.retry || safeSendRetry(err) != tc.safeSend || sendRejected(err) != tc.rejected {
				t.Fatalf("unexpected classification of %v: retry=%t safeSend=%t rejected=%t", err, retry, safeSendRetry(err), sendRejected(err))
			}
			if tc.exactDelay != 0 && delay != tc.exactDelay {
				t.Fatalf("delay %s, want %s", delay, tc.exactDelay)
			}
			if retry && tc.exactDelay == 0 && (delay < 15*time.Second || delay >= 30*time.Second) {
				t.Fatalf("expected capped jitter, got %s", delay)
			}
		})
	}
}

func TestSupervisorQueuesDuringStartupOutage(t *testing.T) {
	var offline atomic.Bool
	offline.Store(true)
	var sent atomic.Int32
	f := newSupervisorFixture(t, func(w http.ResponseWriter, r *http.Request) bool {
		switch filepath.Base(r.URL.Path) {
		case "getMe":
			if offline.Load() {
				w.WriteHeader(http.StatusServiceUnavailable)
				return true
			}
		case "sendMessage":
			sent.Add(1)
			replyWithReceipt(w)
			return true
		}
		return false
	})
	if err := f.Start(); err != nil {
		t.Fatal(err)
	}
	f.waitForStatus(t, func(st Status) bool { return st.State == "reconnecting" && st.NextRetry > 0 })
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	done := make(chan error, 1)
	go func() { done <- f.SendKey(ctx, f.sessionID, "hello", "startup") }()
	f.waitForStatus(t, func(st Status) bool { return st.Pending == 1 })
	if sent.Load() != 0 {
		t.Fatal("sent before verifying bot")
	}
	offline.Store(false)
	if err := <-done; err != nil || sent.Load() != 1 {
		t.Fatalf("sent %d times, err=%v", sent.Load(), err)
	}
}
