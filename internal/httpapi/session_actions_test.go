package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/threave-io/threave/internal/agents"
	"github.com/threave-io/threave/internal/store"
)

func commandSession(t *testing.T, db *store.Store, agentType string, providerID string) store.Session {
	t.Helper()
	ctx := context.Background()
	session, err := db.CreateSession(ctx, store.CreateSessionParams{Title: "Commands", AgentType: agentType})
	if err != nil {
		t.Fatal(err)
	}
	if providerID != "" {
		session, err = db.SetSessionProviderSessionID(ctx, store.SetSessionProviderSessionIDParams{ID: session.ID, ProviderSessionID: providerID})
		if err != nil {
			t.Fatal(err)
		}
	}
	return session
}

func nextCommandTestInput(t *testing.T, agent *blockingAgent) agents.AgentInput {
	t.Helper()
	select {
	case input := <-agent.started:
		return input
	case <-time.After(2 * time.Second):
		t.Fatal("agent did not start")
		return agents.AgentInput{}
	}
}

func TestSubmitClearRecoversReceiptAndKeepsNextProviderThread(t *testing.T) {
	ctx := context.Background()
	agent := newBlockingAgent()
	agent.agentType = "codex"
	db, events, runs, handler := newIntegrationAPI(t, ctx, agent)
	t.Cleanup(agent.release)
	session := commandSession(t, db, agent.agentType, "old-thread")
	live, unsubscribe := events.Subscribe(session.ID)
	defer unsubscribe()
	path := "/api/sessions/" + session.ID + "/messages"
	body := `{"content":"  /clear\n","client_submission_id":"clear-1"}`
	rec := postJSON(handler, path, body)
	var response submitMessageResponse
	decodeJSON(t, rec, &response)
	if rec.Code != 202 || response.AcceptedAs != "action" || response.Action != "clear" || response.RunID != "" {
		t.Fatalf("clear response: %d %#v", rec.Code, response)
	}
	var event store.Event
	select {
	case event = <-live:
	case <-time.After(2 * time.Second):
		t.Fatal("clear event was not published")
	}
	var payload map[string]any
	if err := json.Unmarshal(event.Payload, &payload); err != nil {
		t.Fatal(err)
	}
	if event.Type != "session.action.completed" || payload["action"] != "clear" || payload["client_submission_id"] != "clear-1" {
		t.Fatalf("clear event: %#v", event)
	}
	current, err := db.GetSession(ctx, session.ID)
	if err != nil || current.ProviderSessionID != "" || runs.Active(session.ID) {
		t.Fatalf("clear was broadcast without a persisted reset: %#v %v", current, err)
	}

	// Replace the stored acknowledgement with an unknown receipt to exercise
	// recovery from the event, as when the handler exits after committing it.
	if err := db.CompleteMessageSubmission(ctx, session.ID, "clear-1", 503, []byte(`{}`)); err != nil {
		t.Fatal(err)
	}
	if _, err := db.SetSessionProviderSessionID(ctx, store.SetSessionProviderSessionIDParams{
		ID: session.ID, ProviderSessionID: "new-thread",
	}); err != nil {
		t.Fatal(err)
	}
	replay := postJSON(handler, path, body)
	var recovered submitMessageResponse
	decodeJSON(t, replay, &recovered)
	if replay.Code != 202 || recovered != response {
		t.Fatalf("replay: %d %#v", replay.Code, recovered)
	}
	current, err = db.GetSession(ctx, session.ID)
	if err != nil || current.ProviderSessionID != "new-thread" {
		t.Fatalf("replay reset context again: %#v %v", current, err)
	}
	assertEventTypes(t, listIntegrationEvents(t, ctx, db, session.ID), []string{"session.action.completed"})
}

func TestSubmitCompactAndOrdinarySlashText(t *testing.T) {
	ctx := context.Background()
	for _, test := range []struct {
		content string
		action  agents.AgentAction
	}{
		{"/compact", agents.AgentActionCompact},
		{`Explain "/clear"`, agents.AgentActionMessage},
		{`"/clear"`, agents.AgentActionMessage},
		{"/clear now", agents.AgentActionMessage},
		{"/other", agents.AgentActionMessage},
	} {
		t.Run(test.content, func(t *testing.T) {
			agent := newBlockingAgent()
			agent.agentType = "codex"
			db, _, runs, handler := newIntegrationAPI(t, ctx, agent)
			t.Cleanup(agent.release)
			session := commandSession(t, db, agent.agentType, "existing-thread")
			rec := postJSON(handler, "/api/sessions/"+session.ID+"/messages", fmt.Sprintf(`{"content":%q}`, test.content))
			var response submitMessageResponse
			decodeJSON(t, rec, &response)
			if rec.Code != 202 || response.RunID == "" {
				t.Fatalf("submit: %d %s", rec.Code, rec.Body.String())
			}
			input := nextCommandTestInput(t, agent)
			if input.Action != test.action || input.ProviderSessionID != "existing-thread" {
				t.Fatalf("unexpected agent input: %#v", input)
			}
			if test.action == agents.AgentActionCompact {
				if input.Message != "" || response.AcceptedAs != "action" || response.Action != "compact" {
					t.Fatalf("compact: %#v %#v", input, response)
				}
			} else if input.Message != test.content || response.AcceptedAs != "run" {
				t.Fatalf("message: %#v %#v", input, response)
			}
			agent.release()
			waitFor(t, func() bool { return !runs.Active(session.ID) })
		})
	}
}

func TestSubmitSessionCommandRejections(t *testing.T) {
	for _, test := range []struct {
		name, agentType, body string
		status                int
	}{
		{"clear unsupported", "fake", `{"content":"/clear"}`, 400},
		{"compact unsupported", "opencode", `{"content":"/compact"}`, 400},
		{"compact missing context", "codex", `{"content":"/compact"}`, 409},
		{"archived", "codex", `{"content":"/clear"}`, 409},
		{"steer", "codex", `{"content":"/clear","steer":true}`, 400},
	} {
		t.Run(test.name, func(t *testing.T) {
			ctx := context.Background()
			agent := newBlockingAgent()
			agent.agentType = test.agentType
			db, _, runs, handler := newIntegrationAPI(t, ctx, agent)
			t.Cleanup(agent.release)
			session := commandSession(t, db, test.agentType, "")
			if test.name == "archived" {
				if _, err := db.ArchiveSession(ctx, store.ArchiveSessionParams{ID: session.ID}); err != nil {
					t.Fatal(err)
				}
			}
			rec := postJSON(handler, "/api/sessions/"+session.ID+"/messages", test.body)
			if rec.Code != test.status || runs.Active(session.ID) {
				t.Fatalf("rejection: %d %s", rec.Code, rec.Body.String())
			}
			if test.name == "steer" {
				assertErrorResponse(t, rec, "session commands cannot steer a running agent; queue the command instead")
			}
		})
	}
}

func TestBusySessionCommandsAdvanceQueue(t *testing.T) {
	for _, test := range []struct {
		agentType, command, eventType, nextThread string
	}{
		{"codex", "clear", "session.action.completed", ""},
		{"opencode", "compact", "session.action.failed", "old-thread"},
		{"codex", "compact", "session.action.completed", "old-thread"},
	} {
		t.Run(test.agentType+"/"+test.command, func(t *testing.T) {
			ctx := context.Background()
			agent := newBlockingAgent()
			agent.agentType = test.agentType
			db, _, runs, handler := newIntegrationAPI(t, ctx, agent)
			t.Cleanup(agent.release)
			session := commandSession(t, db, agent.agentType, "old-thread")
			path := "/api/sessions/" + session.ID + "/messages"
			if rec := postJSON(handler, path, `{"content":"first"}`); rec.Code != 202 {
				t.Fatal(rec.Body.String())
			}
			nextCommandTestInput(t, agent)
			body := fmt.Sprintf(`{"content":"/%s","client_submission_id":"busy-command"}`, test.command)
			rec := postJSON(handler, path, body)
			var queued submitMessageResponse
			decodeJSON(t, rec, &queued)
			if rec.Code != 202 || queued.AcceptedAs != "queued" || queued.QueuedMessage == nil {
				t.Fatalf("queue command: %d %s", rec.Code, rec.Body.String())
			}
			if rec := postJSON(handler, path, body); rec.Code != 202 {
				t.Fatal(rec.Body.String())
			}
			if rec := postJSON(handler, path, `{"content":"follow-up"}`); rec.Code != 202 {
				t.Fatal(rec.Body.String())
			}
			agent.release()
			if test.agentType == "codex" && test.command == "compact" {
				input := nextCommandTestInput(t, agent)
				if input.Action != agents.AgentActionCompact || input.Message != "" {
					t.Fatalf("unexpected compact input: %#v", input)
				}
			}
			input := nextCommandTestInput(t, agent)
			if input.Message != "follow-up" || input.ProviderSessionID != test.nextThread {
				t.Fatalf("unexpected follow-up: %#v", input)
			}
			prompt := input.ProviderMessage()
			if test.nextThread == "" {
				if !strings.HasPrefix(prompt, "follow-up\n\nThis session is running inside Threave") {
					t.Fatalf("missing introduction after clear: %q", prompt)
				}
			} else if prompt != "follow-up" {
				t.Fatalf("unexpected context on resume: %q", prompt)
			}
			waitFor(t, func() bool { return !runs.Active(session.ID) })
			count := 0
			for _, event := range listIntegrationEvents(t, ctx, db, session.ID) {
				if event.Type == test.eventType {
					var payload map[string]any
					if err := json.Unmarshal(event.Payload, &payload); err != nil {
						t.Fatal(err)
					}
					if payload["action"] != test.command || payload["queue_item_id"] != queued.QueuedMessage.ID || payload["client_submission_id"] != "busy-command" {
						t.Fatalf("unexpected queue action payload: %#v", payload)
					}
					count++
				}
			}
			if count != 1 {
				t.Fatalf("recorded %d command outcomes, want 1", count)
			}
		})
	}
}

func TestRunNowSessionCommands(t *testing.T) {
	for _, command := range []string{"clear", "compact", "unsupported compact"} {
		t.Run(command, func(t *testing.T) {
			ctx := context.Background()
			agent := newBlockingAgent()
			agent.agentType = "codex"
			prompt, expected := command, "completed"
			if command == "unsupported compact" {
				agent.agentType, prompt, expected = "opencode", "compact", "failed"
			}
			db, _, runs, handler := newIntegrationAPI(t, ctx, agent)
			t.Cleanup(agent.release)
			session := commandSession(t, db, agent.agentType, "old-thread")
			path := "/api/sessions/" + session.ID + "/schedules"
			created := postJSON(handler, path, fmt.Sprintf(`{"prompt":"/%s","cadence":{"kind":"daily","time":"09:00"},"timezone":"UTC","enabled":true}`, prompt))
			var schedule scheduleResponse
			decodeJSON(t, created, &schedule)
			if created.Code != http.StatusCreated {
				t.Fatal(created.Body.String())
			}
			rec := postJSON(handler, path+"/"+schedule.ID+"/run-now", `{}`)
			var queued occurrenceResponse
			decodeJSON(t, rec, &queued)
			if rec.Code != http.StatusAccepted {
				t.Fatal(rec.Body.String())
			}
			var runID string
			if command == "compact" {
				input := nextCommandTestInput(t, agent)
				if input.Action != agents.AgentActionCompact || input.Message != "" || input.Metadata["occurrence_id"] != queued.ID {
					t.Fatalf("unexpected scheduled compact input: %#v", input)
				}
				runID = input.RunID
				agent.release()
			}
			waitFor(t, func() bool {
				occurrence, err := db.GetScheduleOccurrence(ctx, queued.ID)
				return err == nil && occurrence.Status == expected
			})
			occurrence, err := db.GetScheduleOccurrence(ctx, queued.ID)
			if err != nil || occurrence.RunID != runID || (expected == "failed" && occurrence.Error == "") {
				t.Fatalf("unexpected occurrence: %#v %v", occurrence, err)
			}
			if command == "clear" {
				current, err := db.GetSession(ctx, session.ID)
				if err != nil || current.ProviderSessionID != "" {
					t.Fatalf("scheduled clear did not detach provider context: %#v %v", current, err)
				}
			}
			waitFor(t, func() bool { return !runs.Active(session.ID) })
			select {
			case input := <-agent.started:
				t.Fatalf("unexpected agent input: %#v", input)
			default:
			}
		})
	}
}

func TestSessionCommandRequiresStandaloneText(t *testing.T) {
	for _, content := range []string{"/clear", "/compact"} {
		if sessionCommand(content, 1, 0) != "" || sessionCommand(content, 0, 1) != "" {
			t.Fatalf("%s with attachments or skills must stay on the message path", content)
		}
	}
}
