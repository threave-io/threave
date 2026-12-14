package telegram

import (
	"context"
	"encoding/json"
	"net/http"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	"github.com/threave-io/threave/internal/store"
)

func TestScheduleDeliveryReplay(t *testing.T) {
	ctx := context.Background()
	db, err := store.Open(ctx, filepath.Join(t.TempDir(), "schedules.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	sess, err := db.CreateSession(ctx, store.CreateSessionParams{Title: "test", AgentType: "fake"})
	if err != nil {
		t.Fatal(err)
	}
	binding := store.TelegramBinding{SessionID: sess.ID, ID: "paired", BotID: 9, Config: json.RawMessage(`{"state":"connected"}`)}
	if err = db.CreateTelegramBinding(ctx, binding); err != nil {
		t.Fatal(err)
	}
	s := New(ctx, db, nil, nil)
	w := &worker{Service: s, binding: binding}
	d := display{worker: w}
	emit := func(role, kind, run string, data fields) {
		t.Helper()
		data["run_id"] = run
		raw, _ := json.Marshal(data)
		_, err := db.AppendEvent(ctx, store.AppendEventParams{SessionID: sess.ID, Type: kind, Role: role, Status: store.EventStatusCompleted, Payload: raw})
		if err != nil {
			t.Fatal(err)
		}
	}
	for _, tc := range []struct{ run, mode, target, answer, terminal string }{
		{"r1", "full", "old", "private", "completed"},
		{"r2", "silent", "paired", "private", "completed"},
		{"r3", "explicit", "paired", "private", "completed"},
		{"r4", "final", "paired", "", "completed"},
		{"r5", "final", "paired", "private", "failed"},
		{"r6", "final", "paired", "final answer", "completed"},
		{"r7", "full", "paired", "full answer", "completed"},
	} {
		emit("user", "user.message.completed", tc.run, fields{"run_trigger": "schedule", "telegram_delivery": tc.mode, "telegram_schedule_binding": tc.target, "text": "never send this prompt"})
		emit("system", "session.status.updated", tc.run, fields{"status": "running"})
		emit("system", "agent.run.started", tc.run, fields{})
		if tc.mode != "explicit" {
			if err := s.SendForRun(ctx, sess.ID, tc.run, "duplicate", ""); err != ErrDeliveryPolicy {
				t.Fatalf("%s: %v", tc.mode, err)
			}
		}
		emit("assistant", "agent.message.completed", tc.run, fields{"text": "progress " + tc.run})
		if err := d.catchUp(ctx); err != nil {
			t.Fatal(err)
		}
		if tc.mode != "full" || tc.target != "paired" {
			if d.run != "" {
				t.Fatalf("unexpected live previews for %s", tc.run)
			}
		}
		// Simulate a worker restart between commentary and the final response.
		list, err := db.TelegramBindings(ctx, sess.ID)
		if err != nil {
			t.Fatal(err)
		}
		d = display{worker: w, run: list[0].RunID, cursor: list[0].Cursor}
		emit("assistant", "agent.message.completed", tc.run, fields{"text": tc.answer})
		emit("system", "agent.run."+tc.terminal, tc.run, fields{})
		if err := d.catchUp(ctx); err != nil {
			t.Fatal(err)
		}
	}
	// Replaying a checkpoint must not enqueue duplicate deliveries.
	replay := display{worker: w}
	if err := replay.catchUp(ctx); err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"final answer", "progress r7", "full answer", ""} {
		item, _, err := db.ClaimTelegramDelivery(ctx, binding.ID, time.Now())
		if err != nil || item.Text != want {
			t.Fatalf("wanted %q, got %+v %v", want, item, err)
		}
		if item.ID != 0 {
			if err = db.FinishTelegramDelivery(ctx, item, store.TelegramSent, 123, time.Time{}); err != nil {
				t.Fatal(err)
			}
		}
	}
}

func TestScheduledExplicitDeliveryBoundToOriginalChat(t *testing.T) {
	ctx, db, b, _ := outboxFixture(t)
	var sent atomic.Int32
	w := outboxWorker(t, ctx, db, b, func(rw http.ResponseWriter, r *http.Request) {
		sent.Add(1)
		replyWithReceipt(rw)
	})
	runTestOutbox(t, ctx, w)
	run := func(id, target string) {
		t.Helper()
		for _, kind := range []string{"user.message.completed", "session.status.updated"} {
			raw, _ := json.Marshal(fields{"run_id": id, "run_trigger": "schedule", "telegram_delivery": "explicit", "telegram_schedule_binding": target, "status": "running"})
			if _, err := db.AppendEvent(ctx, store.AppendEventParams{SessionID: b.SessionID, Type: kind, Role: "system", Status: store.EventStatusCompleted, Payload: raw}); err != nil {
				t.Fatal(err)
			}
		}
	}
	run("one", "previous")
	if err := w.SendForRun(ctx, b.SessionID, "one", "wrong destination", "key"); err != ErrNotConnected {
		t.Fatal(err)
	}
	run("two", "")
	if err := w.SendForRun(ctx, b.SessionID, "two", "no destination", "key"); err != ErrNotConnected {
		t.Fatal(err)
	}
	for _, id := range []string{"three", "four"} {
		run(id, b.ID)
		if err := w.SendForRun(ctx, b.SessionID, id, "authorized", "key"); err != nil {
			t.Fatal(err)
		}
	}
	if err := w.SendForRun(ctx, b.SessionID, "four", "changed", "key"); err != ErrDeliveryKeyConflict {
		t.Fatal(err)
	}
	if err := w.SendForRun(ctx, "other", "four", "wrong session", "key"); err != ErrRunMismatch {
		t.Fatal(err)
	}
	if sent.Load() != 1 {
		t.Fatalf("sent %d messages", sent.Load())
	}
}
