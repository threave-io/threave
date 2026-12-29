package httpapi

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/threave-io/threave/internal/agents"
	"github.com/threave-io/threave/internal/session"
	"github.com/threave-io/threave/internal/store"
	"github.com/threave-io/threave/internal/telegram"
)

func TestTelegramWebDeliveryScope(t *testing.T) {
	ctx := context.Background()
	a := newBlockingAgent()
	db, _, runs, h := newIntegrationAPI(t, ctx, a)
	defer a.release()
	sess := createIntegrationSession(t, ctx, db)
	bind := func(id string) {
		if err := db.CreateTelegramBinding(ctx, store.TelegramBinding{SessionID: sess.ID, ID: id, BotID: 123, Config: json.RawMessage(`{"state":"connected"}`)}); err != nil {
			t.Fatal(err)
		}
	}
	bind("one")
	mode := func(id, m string) {
		if err := db.SetTelegramMirroring(ctx, id, m); err != nil {
			t.Fatal(err)
		}
	}
	mode("one", "replies")
	submit := func(text string, web bool) {
		req := httptest.NewRequest("POST", "/api/sessions/"+sess.ID+"/messages", strings.NewReader(`{"content":"`+text+`"}`))
		req.Header.Set("Content-Type", "application/json")
		if web {
			req.Header.Set("X-Threave-Client", "web")
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != 202 {
			t.Fatal(rec.Body.String())
		}
	}
	submit("first", true)
	first := nextCommandTestInput(t, a)
	submit("queued", true)
	submit("cli", false)
	mode("one", "conversation")
	a.release()
	second := nextCommandTestInput(t, a)
	nextCommandTestInput(t, a)
	for deadline := time.Now().Add(2 * time.Second); runs.Active(sess.ID); time.Sleep(time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("busy")
		}
	}
	list, err := db.ListEvents(ctx, sess.ID, 0, 100)
	if err != nil {
		t.Fatal(err)
	}
	seen := 0
	for _, e := range list {
		if e.Type != "user.message.completed" {
			continue
		}
		seen++
		var p map[string]any
		if err := json.Unmarshal(e.Payload, &p); err != nil {
			t.Fatal(err)
		}
		if p["text"] == "cli" {
			if p["telegram_web_binding"] != nil {
				t.Fatal(p)
			}
			continue
		}
		if p["telegram_web_binding"] != "one" || p["telegram_web_mode"] != "replies" || p["run_id"] != map[any]string{"first": first.RunID, "queued": second.RunID}[p["text"]] {
			t.Fatal(p)
		}
	}
	if seen != 3 {
		t.Fatal(seen)
	}
	q, err := db.EnqueueMessage(ctx, store.EnqueueMessageParams{SessionID: sess.ID, Content: "old", Web: true})
	if err != nil {
		t.Fatal(err)
	}
	if err = db.DeleteTelegramBinding(ctx, "one"); err != nil {
		t.Fatal(err)
	}
	bind("two")
	mode("two", "conversation")
	if id, _, err := db.TelegramWebTarget(ctx, sess.ID, q.ID); err != nil || id != "" {
		t.Fatalf("redirected to %q %v", id, err)
	}
}

func TestTelegramDispatchAndCancel(t *testing.T) {
	ctx := context.Background()
	a := newBlockingAgent()
	defer a.release()
	db, stream, runs, _ := newIntegrationAPI(t, ctx, a)
	sess := createIntegrationSession(t, ctx, db)
	reg, err := agents.NewRegistry(a)
	if err != nil {
		t.Fatal(err)
	}
	service := telegram.New(ctx, db, stream, runs)
	router := NewRouter(Dependencies{Store: db, Events: stream, Runs: runs, Agents: reg, Telegram: service, Workdir: t.TempDir()})
	for _, tc := range []struct {
		media, body string
		code        int
	}{
		{"text/plain", `{"text":"hello"}`, 415},
		{"application/json", `{"text":" "}`, 400},
		{"application/json", `{"text":"hello"}`, 409},
		{"application/json", `{"text":"hello","image":"YWJj"}`, 400},
		{"application/json", `{"image":"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII="}`, 409},
	} {
		req := httptest.NewRequest("POST", "/api/sessions/"+sess.ID+"/telegram/send", strings.NewReader(tc.body))
		req.Header.Set("Content-Type", tc.media)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != tc.code {
			t.Fatalf("got %d: %s", rec.Code, rec.Body.String())
		}
	}
	if err = db.CreateTelegramBinding(ctx, store.TelegramBinding{ID: "binding", SessionID: sess.ID, BotID: 123, Config: json.RawMessage(`{"state":"connected"}`)}); err != nil {
		t.Fatal(err)
	}
	submit := func(update int64, text string, duration *int64) {
		t.Helper()
		q, err := db.EnqueueMessage(ctx, store.EnqueueMessageParams{SessionID: sess.ID, Content: text, TelegramBinding: "binding", TelegramUpdate: update, VoiceDurationSeconds: duration})
		if err != nil {
			t.Fatal(err)
		}
		if err = service.Dispatch(q); err != nil {
			t.Fatal(err)
		}
	}
	submit(1, "first", nil)
	first := nextCommandTestInput(t, a)
	if first.Message != "first" || !strings.Contains(first.Context, "Telegram") || strings.Contains(first.Context, "transcribed") {
		t.Fatal("missing Telegram context")
	}
	run, err := db.TelegramActiveRun(ctx, "binding")
	if err != nil || run != first.RunID {
		t.Fatal(run, err)
	}
	duration := int64(12)
	submit(2, "/compact", &duration)
	if err = runs.CancelRun(sess.ID, run, session.Cancellation{Source: "telegram"}); err != nil {
		t.Fatal(err)
	}
	next := nextCommandTestInput(t, a)
	if !strings.Contains(next.Context, "transcribed from a Telegram voice note") || next.Metadata["duration_seconds"] != duration || next.Metadata["transcribed"] != true {
		t.Fatalf("missing transcription context: %s %+v", next.Context, next.Metadata)
	}
	if next.Message != "/compact" || next.RunID == first.RunID {
		t.Fatal("bad queue order")
	}
	if runs.CancelRun(sess.ID, run, session.Cancellation{Source: "telegram"}) == nil {
		t.Fatal("stale cancel succeeded")
	}
	a.release()
	for deadline := time.Now().Add(2 * time.Second); runs.Active(sess.ID); time.Sleep(time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("busy")
		}
	}
}
