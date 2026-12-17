package httpapi

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/threave-io/threave/internal/agents"
	"github.com/threave-io/threave/internal/channels"
	"github.com/threave-io/threave/internal/webhook"
)

func TestWebhookProcessesRawMessagesInOrder(t *testing.T) {
	ctx := context.Background()
	agent := newBlockingAgent()
	db, events, runs, _ := newIntegrationAPI(t, ctx, agent)
	defer agent.release()
	sess := createIntegrationSession(t, ctx, db)
	service := webhook.New(ctx, db)
	registry, err := channels.NewRegistry(service)
	if err != nil {
		t.Fatal(err)
	}
	providers, err := agents.NewRegistry(agent)
	if err != nil {
		t.Fatal(err)
	}
	NewRouter(Dependencies{Store: db, Events: events, Runs: runs, Agents: providers, Channels: registry})
	token := strings.Repeat("a", 64)
	if err := db.ConnectWebhook(ctx, sess.ID, token); err != nil {
		t.Fatal(err)
	}
	post := func(body string) {
		rec := httptest.NewRecorder()
		service.ServeHTTP(rec, httptest.NewRequest("POST", "/webhooks/"+token, strings.NewReader(body)))
		if rec.Code != 202 {
			t.Fatal(rec.Code)
		}
	}
	expect := func(body string) {
		select {
		case input := <-agent.started:
			if input.SessionID != sess.ID || input.Message != body || input.Metadata["run_trigger"] != "webhook" {
				t.Fatalf("unexpected input: %+v", input)
			}
		case <-time.After(3 * time.Second):
			t.Fatal("agent did not start")
		}
	}
	const first = "  {\"x\":true}\n"
	post(first)
	expect(first)
	post("/compact")
	post("third")
	agent.release()
	expect("/compact")
	expect("third")
	waitFor(t, func() bool { return !runs.Active(sess.ID) })
}
