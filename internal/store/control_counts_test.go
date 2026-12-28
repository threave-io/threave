package store

import (
	"bytes"
	"context"
	"encoding/json"
	"testing"
)

func TestControlCountsFollowSessionAndReplay(t *testing.T) {
	ctx := context.Background()
	s := newTestStore(t, ctx)
	session := createTestSession(t, ctx, s)
	var live []Event
	for _, step := range []struct {
		eventType, request  string
		inputs, permissions int64
	}{
		{"agent.input.requested", "A", 1, 0},
		{"agent.input.requested", "B", 2, 0},
		{"agent.permission.requested", "P", 2, 1},
		{"agent.input.submitted", "A", 2, 1},
		{"agent.input.answered", "A", 1, 1},
		{"agent.input.answered", "A", 1, 1},
		{"agent.input.cancelled", "A", 1, 1},
		{"agent.input.cancelled", "B", 0, 1},
		{"agent.input.requested", "C", 1, 1},
		{"agent.input.failed", "C", 0, 1},
		{"agent.run.completed", "", 0, 0},
		{"agent.run.started", "", 0, 0},
		{"agent.permission.requested", "Q", 0, 1},
		{"agent.permission.resolved", "P", 0, 1},
		{"agent.permission.requested", "R", 0, 2},
		{"agent.permission.cancelled", "Q", 0, 1},
		{"agent.permission.resolved", "Q", 0, 1},
		{"agent.permission.resolved", "R", 0, 0},
	} {
		payload := `{}`
		if step.request != "" {
			payload = `{"request_id":"` + step.request + `"}`
		}
		event := appendTestEventWithType(t, ctx, s, session.ID, step.eventType, payload)
		live = append(live, event)
		got, err := s.GetSession(ctx, session.ID)
		if err != nil {
			t.Fatal(err)
		}
		if got.PendingInputCount != step.inputs || got.PendingPermissionCount != step.permissions || got.LastEventSeq != event.Seq {
			t.Fatalf("snapshot after %s %s: %#v", step.eventType, step.request, got)
		}
		if step.request == "" || step.eventType == "agent.input.submitted" {
			if string(event.Payload) != payload {
				t.Fatalf("unexpected enrichment for %s: %s", event.Type, event.Payload)
			}
			continue
		}
		var counts struct {
			Inputs      *int64 `json:"session_pending_input_count"`
			Permissions *int64 `json:"session_pending_permission_count"`
		}
		if err := json.Unmarshal(event.Payload, &counts); err != nil {
			t.Fatal(err)
		}
		if counts.Inputs == nil || *counts.Inputs != step.inputs || counts.Permissions == nil || *counts.Permissions != step.permissions {
			t.Fatalf("%s %s: want %d inputs and %d permissions, got %s", step.eventType, step.request, step.inputs, step.permissions, event.Payload)
		}
	}

	// Reconnect from a snapshot with multiple outstanding controls after all
	// have resolved. Each replayed count belongs to its original sequence.
	after := live[2]
	sessionReplay, err := s.ListEventsFiltered(ctx, session.ID, after.Seq, len(live), EventListFilter{})
	if err != nil {
		t.Fatal(err)
	}
	globalReplay, err := s.ListGlobalEventsFiltered(ctx, after.GlobalSeq, len(live), EventListFilter{})
	if err != nil {
		t.Fatal(err)
	}
	want := live[3:]
	for source, replay := range map[string][]Event{"session": sessionReplay, "global": globalReplay} {
		if len(replay) != len(want) {
			t.Fatalf("%s replay: got %d events, want %d", source, len(replay), len(want))
		}
		for i, e := range replay {
			if e.ID != want[i].ID || e.Seq != want[i].Seq || !bytes.Equal(e.Payload, want[i].Payload) {
				t.Fatalf("%s replay: got %#v, want %#v", source, e, want[i])
			}
		}
	}
}

func TestControlCountsReplaceReservedFieldsAndPreserveDetails(t *testing.T) {
	ctx := context.Background()
	s := newTestStore(t, ctx)
	session := createTestSession(t, ctx, s)
	event := appendTestEventWithType(t, ctx, s, session.ID, "agent.permission.requested", `{
		"request_id":"P", "session_pending_input_count":47, "session_pending_permission_count":-1,
		"raw":{"item_id":9007199254740993,"session_pending_input_count":47},
		"provider":"test","usage":{"context_id":"ctx","total_tokens":42}
	}`)
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(event.Payload, &fields); err != nil {
		t.Fatal(err)
	}
	if string(fields["session_pending_input_count"]) != "0" || string(fields["session_pending_permission_count"]) != "1" ||
		string(fields["session_total_tokens"]) != "42" || string(fields["request_id"]) != `"P"` ||
		string(fields["raw"]) != `{"item_id":9007199254740993,"session_pending_input_count":47}` {
		t.Fatalf("unexpected control payload: %s", event.Payload)
	}
}

func TestControlCountsPreserveLegacyPayloadBehaviorAndRollback(t *testing.T) {
	ctx := context.Background()
	s := newTestStore(t, ctx)
	session := createTestSession(t, ctx, s)
	event := appendTestEventWithType(t, ctx, s, session.ID, "agent.input.requested", `null`)
	if string(event.Payload) != "null" {
		t.Fatalf("unexpected null payload: %s", event.Payload)
	}
	for _, params := range []AppendEventParams{
		{SessionID: session.ID, Seq: event.Seq, Type: "agent.input.requested", Status: EventStatusStarted, Payload: json.RawMessage(`{}`)},
		{SessionID: session.ID, Type: "agent.permission.requested", Status: EventStatusStarted, Payload: json.RawMessage(`[]`)},
	} {
		if _, err := s.AppendEvent(ctx, params); err == nil {
			t.Fatalf("expected append failure for %#v", params)
		}
	}
	got, err := s.GetSession(ctx, session.ID)
	if err != nil || got.PendingInputCount != 1 || got.PendingPermissionCount != 0 || got.EventCount != 1 {
		t.Fatalf("invalid append changed snapshot: %#v %v", got, err)
	}
}
