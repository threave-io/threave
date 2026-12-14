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
	"testing"
	"time"

	"github.com/threave-io/threave/internal/events"
	"github.com/threave-io/threave/internal/session"
	"github.com/threave-io/threave/internal/store"
)

func TestPrivateSession(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	dir := t.TempDir()
	db, err := store.Open(ctx, filepath.Join(dir, "db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	stream, err := events.NewService(db)
	if err != nil {
		t.Fatal(err)
	}
	sess, err := db.CreateSession(ctx, store.CreateSessionParams{Title: "Telegram", AgentType: "fake"})
	if err != nil {
		t.Fatal(err)
	}
	s := New(ctx, db, stream, session.NewManager())
	s.dir = dir
	if err = os.WriteFile(filepath.Join(dir, "demo.json"), []byte(`{"token":"1:private","sender_id":9}`), 0600); err != nil {
		t.Fatal(err)
	}
	batch := make(chan []fields, 5)
	sent := make(chan string, 20)
	queued := make(chan store.QueuedMessage, 5)
	s.Dispatch = func(q store.QueuedMessage) error { queued <- q; return nil }
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var result any
		var req fields
		_ = json.NewDecoder(r.Body).Decode(&req)
		switch filepath.Base(r.URL.Path) {
		case "getMe":
			result = fields{"id": 1, "username": "demo_bot", "is_bot": true}
		case "getWebhookInfo":
			result = fields{"url": ""}
		case "getUpdates":
			select {
			case result = <-batch:
			case <-r.Context().Done():
				return
			case <-time.After(time.Second):
				result = []fields{}
			}
		case "sendMessage":
			if req["text"] == "simulate failure" {
				http.Error(w, r.URL.Path, 500)
				return
			}
			if req["chat_id"] != float64(9) {
				t.Errorf("wrong chat %v", req)
			}
			if (req["text"] == "answer" || req["text"] == "scheduled notice") && req["disable_notification"] != true {
				t.Error("muted reply was not silent")
			}
			if req["text"] == "web answer" && req["disable_notification"] == true {
				t.Error("reply remained silent after unmute")
			}
			sent <- req["text"].(string)
			result = fields{"message_id": 55}
		default:
			result = true
		}
		_ = json.NewEncoder(w).Encode(fields{"ok": true, "result": result})
	}))
	defer server.Close()
	defer cancel()
	s.endpoint = server.URL
	manage := func(action string) Status {
		t.Helper()
		st, err := s.Manage(ctx, sess.ID, action, "demo")
		if err != nil {
			t.Fatal(err)
		}
		return st
	}
	update := func(id, user int, kind, text string) fields {
		return fields{"update_id": id, "message": fields{"date": time.Now().Unix() + 1, "chat": fields{"type": kind, "id": 9}, "from": fields{"id": user}, "text": text}}
	}
	rejectSend := func() {
		t.Helper()
		if err := s.Send(ctx, sess.ID, "must not send"); err != ErrNotConnected {
			t.Fatalf("expected inactive chat, got %v", err)
		}
	}
	rejectSend()
	st := manage("connect")
	rejectSend()
	if st.State != "pairing" || st.Code == "" {
		t.Fatal(st)
	}
	batch <- []fields{update(1, 8, "private", st.Code), update(2, 9, "group", st.Code), update(3, 9, "private", "/start"), update(4, 9, "private", "/start "+st.Code)}
	notice := func(want string) {
		t.Helper()
		select {
		case text := <-sent:
			if !strings.Contains(text, want) || strings.Contains(text, st.Code) {
				t.Fatalf("unexpected pairing notice %q", text)
			}
		case <-time.After(5 * time.Second):
			t.Fatalf("missing %q notice", want)
		}
	}
	notice("Send the pairing code")
	notice("Confirm chat")
	// The mock observes a request before the receipt is stored. Confirming
	// immediately can cancel that receipt and create a second uncertain send.
	for deadline := time.Now().Add(2 * time.Second); ; time.Sleep(time.Millisecond * 10) {
		if state := manage(""); state.State == "matched" && state.Uncertain == 0 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal(manage(""))
		}
	}
	rejectSend()
	manage("confirm")
	notice("Connected to Threave")
	if err := s.Send(ctx, sess.ID, "simulate failure"); err == nil || !strings.Contains(err.Error(), "unconfirmed") || strings.Contains(err.Error(), "private") {
		t.Fatalf("unexpected send error: %v", err)
	}
	if st := manage(""); st.State != "connected" || st.Uncertain != 1 {
		t.Fatalf("failed send state: %+v", st)
	}
	if err := s.Send(ctx, sess.ID, "  "); err == nil {
		t.Fatal("accepted blank message")
	}
	if err := s.Send(ctx, "another-session", "hello"); err != ErrNotConnected {
		t.Fatal("wrong session", err)
	}
	batch <- []fields{update(5, 8, "private", "wrong"), update(6, 9, "private", "hello"), update(6, 9, "private", "duplicate")}
	var q store.QueuedMessage
	select {
	case q = <-queued:
	case <-time.After(5 * time.Second):
		t.Fatal(manage(""))
	}
	if q.Content != "hello" || q.SourceKind != "telegram" {
		t.Fatal(q)
	}
	emit := func(kind string, data fields) {
		t.Helper()
		raw, _ := json.Marshal(data)
		if _, err = stream.Append(ctx, events.AppendParams{SessionID: sess.ID, Role: "assistant", Type: kind, Status: store.EventStatusCompleted, Payload: raw}); err != nil {
			t.Fatal(err)
		}
	}
	emit("session.mute.updated", fields{"muted": true})
	if err := s.Send(ctx, sess.ID, "scheduled notice"); err != nil {
		t.Fatal(err)
	}
	notice("scheduled notice")
	emit("user.message.completed", fields{"telegram_binding": q.SourceID, "run_id": "chat"})
	emit("agent.message.completed", fields{"run_id": "web", "text": "private"})
	emit("agent.thinking.completed", fields{"run_id": "chat", "text": "hidden"})
	emit("agent.message.completed", fields{"run_id": "chat", "text": "answer"})
	emit("agent.run.completed", fields{"run_id": "chat"})
	select {
	case got := <-sent:
		if got != "answer" {
			t.Fatal(got)
		}
	case <-time.After(5 * time.Second):
		t.Fatal(manage(""))
	}
	emit("session.mute.updated", fields{"muted": false})
	for _, mode := range []string{"replies", "conversation"} {
		if _, err := s.Manage(ctx, sess.ID, "mirror", mode); err != nil {
			t.Fatal(err)
		}
		if manage("").Mode != mode {
			t.Fatal("lost delivery setting")
		}
		emit("user.message.completed", fields{"telegram_web_binding": q.SourceID, "telegram_web_mode": mode, "run_id": mode, "text": "question"})
		emit("agent.message.completed", fields{"run_id": "scheduled", "text": "hidden"})
		emit("agent.message.completed", fields{"run_id": mode, "text": "web answer"})
		emit("agent.run.completed", fields{"run_id": mode})
		want := []string{"web answer"}
		if mode == "conversation" {
			want = []string{"You · Web\nquestion", "web answer"}
		}
		for _, text := range want {
			select {
			case got := <-sent:
				if got != text {
					t.Fatalf("got %q, want %q", got, text)
				}
			case <-time.After(5 * time.Second):
				t.Fatal("missing web reply")
			}
		}
	}
	manage("pause")
	rejectSend()
	manage("resume")
	batch <- []fields{update(6, 9, "private", "duplicate"), update(7, 9, "private", "next")}
	select {
	case got := <-queued:
		if got.Content != "next" {
			t.Fatal(got)
		}
	case <-time.After(5 * time.Second):
		t.Fatal(manage(""))
	}
	manage("disconnect")
	rejectSend()
	if len(sent) != 0 || len(queued) != 0 {
		t.Fatal("duplicate delivery")
	}
	pending, err := db.ListQueuedMessages(ctx, sess.ID)
	if err != nil || len(pending) != 0 {
		t.Fatal(pending, err)
	}
}

func TestUncertainDeliveryAndSecretIsolation(t *testing.T) {
	ctx := context.Background()
	db, err := store.Open(ctx, filepath.Join(t.TempDir(), "db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	calls := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { calls++; http.Error(w, r.URL.Path, 500) }))
	defer server.Close()
	w := worker{Service: &Service{db: db}, bot: bot{server.URL + "/botSECRET/"}, binding: store.TelegramBinding{ID: "first"}}
	if err = w.send(ctx, "k", "message"); err == nil || strings.Contains(fmt.Sprint(err), "SECRET") {
		t.Fatal(err)
	}
	if err = w.send(ctx, "k", "message"); err != nil || calls != 1 {
		t.Fatal("resent uncertain message")
	}
	w.binding.ID = "second"
	if err = w.send(ctx, "k", "message"); err == nil || calls != 2 {
		t.Fatal("unrelated delivery blocked")
	}
}

func TestActivityOnlyShowsSafeLabels(t *testing.T) {
	d := display{}
	p := payload{Tool: "private tool", Kind: "commandExecution", Item: "secret"}
	d.tool(p, store.Event{Type: "tool.call.started"})
	d.tool(p, store.Event{Type: "tool.call.completed", Status: store.EventStatusCompleted})
	d.tool(payload{Tool: "exec"}, store.Event{Type: "tool.call.started"})
	if got := d.activity(); got != "✓ Command" {
		t.Fatal(got)
	}
}
