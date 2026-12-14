package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/threave-io/threave/internal/controlcli"
	"github.com/threave-io/threave/internal/store"
)

func TestSessionReadAcrossCLIAndBrowser(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "reads.db")
	db, err := store.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = db.Close() }()
	router := NewRouter(Dependencies{Store: db})
	server := httptest.NewServer(router)
	defer server.Close()
	appendResult := func(id string) int64 {
		event, err := db.AppendEvent(ctx, store.AppendEventParams{SessionID: id, Type: "agent.message.completed", Role: "assistant", Status: store.EventStatusCompleted, Payload: json.RawMessage(`{"text":"done"}`)})
		if err != nil {
			t.Fatal(err)
		}
		return event.Seq
	}
	create := func() string {
		sess, err := db.CreateSession(ctx, store.CreateSessionParams{AgentType: "fake"})
		if err != nil {
			t.Fatal(err)
		}
		appendResult(sess.ID)
		return sess.ID
	}
	first, second, archived := create(), create(), create()
	if _, err := db.ArchiveSession(ctx, store.ArchiveSessionParams{ID: archived}); err != nil {
		t.Fatal(err)
	}
	run := func(target string) {
		var stdout bytes.Buffer
		cli := controlcli.CLI{Stdout: &stdout, Stderr: &bytes.Buffer{}}
		if err := cli.Run(ctx, []string{"sessions", "read", target, "--server", server.URL, "--json"}); err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(stdout.String(), first) {
			t.Fatal(stdout.String())
		}
	}
	check := func(id string, read, attention int64) {
		t.Helper()
		session, err := db.GetSession(ctx, id)
		if err != nil || session.ReadSeq != read || session.NotificationAttentionSeq != attention {
			t.Fatalf("%s read=%d attention=%d err=%v", id, session.ReadSeq, session.NotificationAttentionSeq, err)
		}
	}
	mark := func(seq int64) {
		if err := db.MarkNotificationAttention(ctx, store.MarkNotificationAttentionParams{SessionID: first, Seq: seq, EventType: "agent.run.completed"}); err != nil {
			t.Fatal(err)
		}
	}
	mark(1)
	run(first)
	check(first, 1, 0)
	check(second, 0, 0)
	mark(1) // Late push receipt.
	check(first, 1, 0)
	if seq := appendResult(first); seq != 2 {
		t.Fatalf("read created activity, next seq %d", seq)
	}
	mark(2)
	request := func(body string, want int) {
		t.Helper()
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/sessions/read", strings.NewReader(body)))
		if rec.Code != want {
			t.Fatalf("%d: %s", rec.Code, rec.Body)
		}
	}
	request(`{"session_id":"`+first+`","seq":1}`, 200)
	check(first, 1, 2)
	request(`{"session_id":"`+first+`","seq":999}`, 200)
	request(`{"session_id":"`+first+`","seq":1}`, 200)
	check(first, 2, 0)
	request(`{"session_id":"missing"}`, 404)
	request(`{}`, 400)
	request(`{"session_id":"s","all":true}`, 400)
	request(`{"all":true,"seq":1}`, 400)
	run("--all")
	check(second, 1, 0)
	check(archived, 0, 0)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/sessions/read", nil))
	var result struct{ Reads map[string]int64 }
	if json.Unmarshal(rec.Body.Bytes(), &result) != nil || len(result.Reads) != 2 || result.Reads[first] != 2 || result.Reads[second] != 1 {
		t.Fatal(rec.Body.String())
	}
	server.Close()
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	db, err = store.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	check(first, 2, 0)
}
