package webhook

import (
	"context"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/threave-io/threave/internal/store"
)

func TestWebhookLifecycle(t *testing.T) {
	ctx := context.Background()
	db, err := store.Open(ctx, filepath.Join(t.TempDir(), "db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	session, err := db.CreateSession(ctx, store.CreateSessionParams{Title: "Webhook", AgentType: "fake"})
	if err != nil {
		t.Fatal(err)
	}
	s := New(ctx, db)
	if _, err := s.ManageChannel(ctx, session.ID, "connect", ""); err == nil {
		t.Fatal("connected without a listener")
	}
	s.base = "https://hooks.example.org"
	manage := func(action string) Status {
		t.Helper()
		result, err := s.ManageChannel(ctx, session.ID, action, "")
		if err != nil {
			t.Fatal(err)
		}
		return result.(Status)
	}
	url := manage("connect").URL
	if !strings.HasPrefix(url, s.base+"/webhooks/") || manage("").URL != url || manage("connect").URL != url {
		t.Fatal("missing or unstable webhook URL")
	}
	deliveries := 0
	s.SetDispatch(func(q store.QueuedMessage) error {
		pending, err := db.ListQueuedMessages(ctx, session.ID)
		deliveries++
		if err != nil || len(pending) != deliveries || pending[deliveries-1].ID != q.ID || q.SourceKind != "webhook" || q.SourceID != "" {
			t.Fatal("dispatch did not follow durable enqueue", err)
		}
		return nil
	})
	check := func(method, target, body string, want int) {
		t.Helper()
		rec := httptest.NewRecorder()
		s.ServeHTTP(rec, httptest.NewRequest(method, target, strings.NewReader(body)))
		if rec.Code != want {
			t.Fatalf("got %d want %d", rec.Code, want)
		}
	}
	check("GET", url, "hello", 404)
	check("POST", "/api/sessions", "hello", 404)
	check("POST", url, " ", 400)
	check("POST", url, "\xff", 400)
	check("POST", url, strings.Repeat("a", maxBody+1), 413)
	for i := 0; i < 5; i++ {
		check("POST", url, "hello", 202)
	}
	check("POST", url, "hello", 429)
	if manage("disconnect").URL != "" || manage("connect").URL == url {
		t.Fatal("URL was not rotated")
	}
	check("POST", url, "hello", 404)
	if deliveries != 5 {
		t.Fatal(deliveries)
	}
}

func TestWebhookBase(t *testing.T) {
	const addr = "127.0.0.1:18492"
	if base, err := webhookBase("", addr); err != nil || base != "http://"+addr {
		t.Fatal(base, err)
	}
	if base, err := webhookBase("https://hooks.example.org:8443/", addr); err != nil || base != "https://hooks.example.org:8443" {
		t.Fatal(base, err)
	}
	for _, bad := range []string{"http://example.org", "https://example.org/path", "https://user@example.org", "https://example.org?x", "https://example.org#x", "/"} {
		if _, err := webhookBase(bad, addr); err == nil {
			t.Errorf("accepted %s", bad)
		}
	}
}
