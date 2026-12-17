package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/threave-io/threave/internal/agents"
	eventservice "github.com/threave-io/threave/internal/events"
	"github.com/threave-io/threave/internal/store"
)

func TestResumedAndQueuedRunsApplyCurrentInstructionPins(t *testing.T) {
	ctx := context.Background()
	agent := newBlockingAgent()
	agent.agentType = "codex"
	db, events, runs, handler := newIntegrationAPI(t, ctx, agent)
	t.Cleanup(agent.release)
	session := commandSession(t, db, agent.Type(), "existing-thread")
	path := "/api/sessions/" + session.ID
	addMessage := func(message string) string {
		t.Helper()
		event, err := events.Append(ctx, eventservice.AppendParams{
			SessionID: session.ID, Type: "user.message.completed", Role: "user", Status: store.EventStatusCompleted,
			Payload: json.RawMessage(`{"text":` + quoteJSON(message) + `}`),
		})
		if err != nil {
			t.Fatal(err)
		}
		return path + "/instructions/" + strconv.FormatInt(event.Seq, 10)
	}
	oldPin := addMessage("Use tabs.")
	firstPin := addMessage("Keep changes small.")
	secondPin := addMessage("Prefer table tests.")
	if rec := putJSON(handler, oldPin, ""); rec.Code != http.StatusOK {
		t.Fatalf("initial pin: %d %s", rec.Code, rec.Body)
	}
	if rec := postJSON(handler, path+"/messages", `{"content":"Current request"}`); rec.Code != http.StatusAccepted {
		t.Fatalf("submit message: %d %s", rec.Code, rec.Body)
	}
	first := nextCommandTestInput(t, agent)
	if first.ProviderSessionID != "existing-thread" || first.Message != "Current request" || !slices.Equal(first.PinnedInstructions, []string{"Use tabs."}) {
		t.Fatalf("unexpected resumed run input: %#v", first)
	}
	stored := listIntegrationEvents(t, ctx, db, session.ID)
	assertRunInstructionPins(t, stored[len(stored)-1], first.RunID, []int64{1})

	if rec := postJSON(handler, path+"/messages", `{"content":"Queued request"}`); rec.Code != http.StatusAccepted {
		t.Fatalf("queue message: %d %s", rec.Code, rec.Body)
	}
	if rec := deleteRequest(handler, oldPin); rec.Code != http.StatusOK {
		t.Fatalf("remove pin: %d %s", rec.Code, rec.Body)
	}
	for _, pin := range []string{secondPin, firstPin} {
		if rec := putJSON(handler, pin, ""); rec.Code != http.StatusOK {
			t.Fatalf("add pin: %d %s", rec.Code, rec.Body)
		}
	}
	agent.release()
	second := nextCommandTestInput(t, agent)
	if second.ProviderSessionID != "existing-thread" || second.Message != "Queued request" || !slices.Equal(second.PinnedInstructions, []string{"Prefer table tests.", "Keep changes small."}) {
		t.Fatalf("unexpected queued run input: %#v", second)
	}
	if prompt := second.ProviderMessage(); strings.Contains(prompt, "Use tabs.") || !strings.HasSuffix(prompt, "</threave_pinned_instructions>\n\nQueued request") {
		t.Fatalf("unexpected queued provider prompt: %q", prompt)
	}
	waitFor(t, func() bool { return !runs.Active(session.ID) })

	if rec := postJSON(handler, path+"/compact", ""); rec.Code != http.StatusAccepted {
		t.Fatalf("compact: %d %s", rec.Code, rec.Body)
	}
	compact := nextCommandTestInput(t, agent)
	if compact.Action != agents.AgentActionCompact || len(compact.PinnedInstructions) != 0 {
		t.Fatalf("unexpected compact input: %#v", compact)
	}
	waitFor(t, func() bool { return !runs.Active(session.ID) })

	var pinEvents []store.Event
	var messages []string
	for _, event := range listIntegrationEvents(t, ctx, db, session.ID) {
		switch event.Type {
		case "agent.run.instructions.applied":
			pinEvents = append(pinEvents, event)
		case "user.message.completed":
			messages = append(messages, decodeEventPayload(t, event)["text"].(string))
		}
	}
	if len(pinEvents) != 2 {
		t.Fatalf("expected pin snapshot events for the two prompt runs, got %#v", pinEvents)
	}
	assertRunInstructionPins(t, pinEvents[1], second.RunID, []int64{3, 2})
	if !slices.Equal(messages, []string{"Use tabs.", "Keep changes small.", "Prefer table tests.", "Current request", "Queued request"}) {
		t.Fatalf("unexpected user history: %q", messages)
	}
}

func assertRunInstructionPins(t *testing.T, event store.Event, runID string, want []int64) {
	t.Helper()
	var payload struct {
		RunID             string  `json:"run_id"`
		PinnedMessageSeqs []int64 `json:"pinned_message_seqs"`
	}
	if err := json.Unmarshal(event.Payload, &payload); err != nil {
		t.Fatal(err)
	}
	if event.Type != "agent.run.instructions.applied" || payload.RunID != runID || !slices.Equal(payload.PinnedMessageSeqs, want) {
		t.Fatalf("expected pins %v for run %s, got %s: %s", want, runID, event.Type, event.Payload)
	}
}
