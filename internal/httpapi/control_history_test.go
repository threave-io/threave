package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/threave-io/threave/internal/agents/fake"
	eventservice "github.com/threave-io/threave/internal/events"
	"github.com/threave-io/threave/internal/store"
)

func TestHistoryRecoversActiveControlsAtServerWatermark(t *testing.T) {
	ctx := context.Background()
	db, service, runs, handler := newIntegrationAPI(t, ctx, fake.New())
	session := createIntegrationSession(t, ctx, db)
	_, finish, err := runs.Register(ctx, session.ID)
	if err != nil {
		t.Fatal(err)
	}
	defer finish()

	add := func(kind, payload string) store.Event {
		t.Helper()
		event, err := service.Append(ctx, eventservice.AppendParams{
			SessionID: session.ID, Type: kind, Role: "assistant",
			Status: store.EventStatusCompleted, Payload: json.RawMessage(payload),
		})
		if err != nil {
			t.Fatal(err)
		}
		return event
	}
	history := func(query string, permissions ...int64) eventHistoryResponse {
		t.Helper()
		rec := get(handler, "/api/sessions/"+session.ID+"/events?"+query)
		if rec.Code != http.StatusOK {
			t.Fatalf("history: %d %s", rec.Code, rec.Body.String())
		}
		var result eventHistoryResponse
		decodeJSON(t, rec, &result)
		if result.PermissionEvents == nil || result.InputEvents == nil {
			t.Fatal("expected authoritative control arrays, even when empty")
		}
		if got := eventSeqs(result.PermissionEvents); !slices.Equal(got, permissions) {
			t.Fatalf("permissions for %s: got %v, want %v", query, got, permissions)
		}
		return result
	}

	const request = `{"request_id":"a","command":"bun test","options":[{"id":"allow-once","decision":"allow","scope":"once"}]}`
	stale := add("agent.permission.requested", `{"request_id":"stale"}`)
	add("agent.run.cancelled", `{}`)
	add("agent.run.started", `{}`)
	first := add("agent.permission.requested", request)
	second := add("agent.permission.requested", `{"request_id":"b"}`)
	input := add("agent.input.requested", `{"request_id":"q"}`)
	last := add("agent.thinking.started", `{}`)

	for _, query := range []string{"tail=true&limit=1", "limit=1", fmt.Sprintf("after_seq=%d", last.Seq)} {
		resp := history(query, first.Seq, second.Seq)
		if resp.Page.ServerLastSeq != last.Seq || len(resp.Events) > 1 || len(resp.InputEvents) != 1 || resp.InputEvents[0].Seq != input.Seq {
			t.Fatalf("unexpected page or input state: %#v", resp)
		}
		prompt := resp.PermissionEvents[0]
		if prompt.Type != first.Type || prompt.ID != first.ID || prompt.SessionID != session.ID || !bytes.Equal(prompt.Payload, first.Payload) {
			t.Fatalf("permission detail changed: %s", prompt.Payload)
		}
	}
	add("agent.permission.resolved", `{"request_id":"a","option_id":"allow-once"}`)
	add("agent.input.answered", `{"request_id":"q"}`)
	before := history(fmt.Sprintf("before_seq=%d&limit=1", stale.Seq+1), second.Seq)
	if before.Page.LastSeq != stale.Seq || len(before.InputEvents) != 0 {
		t.Fatalf("older page revived stale controls: %#v", before)
	}
	add("agent.permission.cancelled", `{"request_id":"b"}`)
	history("limit=1")
	add("agent.permission.requested", request)
	finish()
	history("tail=true&limit=1")
}

func TestOversizedPermissionIsNeverAnActionablePartialCommand(t *testing.T) {
	for _, data := range []map[string]any{
		{"command": strings.Repeat("x", maxOtherEventPayloadBytes) + " hidden suffix"},
		{"command": "review", "tool_input": map[string]any{"blob": "private"}},
		{"command": "review", "blob": "private", "raw": json.RawMessage("1e400")},
	} {
		data["request_id"] = "approval"
		data["options"] = []map[string]string{{"id": "allow-once", "decision": "allow"}}
		data["session_pending_input_count"] = 0
		data["session_pending_permission_count"] = 1
		event := testEventWithPayload(42, "agent.permission.requested", data)
		response := newEventResponse(event)
		var marker map[string]any
		if err := json.Unmarshal(response.Payload, &marker); err != nil {
			t.Fatal(err)
		}
		want := map[string]any{
			"_gorchestra_truncated": true, "_gorchestra_original_bytes": float64(len(event.Payload)),
			"session_pending_input_count": float64(0), "session_pending_permission_count": float64(1),
		}
		if !reflect.DeepEqual(marker, want) {
			t.Fatalf("expected only redaction metadata and counts, got %d bytes", len(response.Payload))
		}
		stream := httptest.NewRecorder()
		if err := writeSSE(stream, event); err != nil {
			t.Fatal(err)
		}
		if _, err := writeGlobalSSE(stream, event); err != nil {
			t.Fatal(err)
		}
		if bytes.Count(stream.Body.Bytes(), response.Payload) != 2 {
			t.Fatal("SSE and history exposed different approval payloads")
		}
	}
}

func TestControlTruncationRetainsOnlySafeCounts(t *testing.T) {
	// Many small items defeat the individual string limit and force the
	// payload fallback. A tighter transcript budget also exercises both
	// directions of window compaction on an otherwise complete payload.
	large := strings.Repeat("0,", maxOtherEventPayloadBytes/2) + "0"
	for _, kind := range []string{
		"agent.input.requested", "agent.input.answered", "agent.input.failed", "agent.input.cancelled",
		"agent.permission.requested", "agent.permission.resolved", "agent.permission.cancelled",
	} {
		event := testEventWithPayload(1, kind, map[string]any{
			"request_id": "control", "raw": json.RawMessage("[" + large + "]"),
			"session_pending_input_count": 2, "session_pending_permission_count": 0,
		})
		check := func(payload json.RawMessage, marker string) {
			t.Helper()
			var fields map[string]any
			if err := json.Unmarshal(payload, &fields); err != nil {
				t.Fatal(err)
			}
			if fields[marker] != true || fields["session_pending_input_count"] != float64(2) ||
				fields["session_pending_permission_count"] != float64(0) || fields["request_id"] != nil || fields["raw"] != nil {
				t.Fatalf("%s %s: invalid %d-byte marker", kind, marker, len(payload))
			}
		}
		check(newEventResponse(event).Payload, "_gorchestra_truncated")
		event = testEventWithPayload(1, kind, map[string]any{
			"request_id": "control", "raw": strings.Repeat("x", 1024),
			"session_pending_input_count": 2, "session_pending_permission_count": 0,
		})
		for _, latest := range []bool{true, false} {
			responses := boundedEventResponses([]store.Event{event}, latest, 512)
			if len(responses) != 1 || encodedEventResponsesBytes(responses)+2 > 512 {
				t.Fatalf("invalid bounded window for %s", kind)
			}
			check(responses[0].Payload, "_gorchestra_window_truncated")
		}
	}
	for _, invalid := range []any{-1, 0.5, nil, true, "1", 9007199254740992} {
		event := testEventWithPayload(1, "agent.permission.requested", map[string]any{
			"command":                     strings.Repeat("x", maxOtherEventPayloadBytes),
			"session_pending_input_count": invalid, "session_pending_permission_count": 9007199254740991,
		})
		response := newEventResponse(event)
		if bytes.Contains(response.Payload, []byte("session_pending_input_count")) ||
			!bytes.Contains(response.Payload, []byte(`"session_pending_permission_count":9007199254740991`)) {
			t.Fatalf("incorrect count validation for %v: %s", invalid, response.Payload)
		}
	}
}

func TestWindowCompactionDoesNotGrowSmallControlsOrTrustUnrelatedCounts(t *testing.T) {
	events := []store.Event{
		testEvent(1, "user.message.completed"),
		testEventWithPayload(2, "agent.input.answered", map[string]any{"session_pending_input_count": 0}),
		testEventWithPayload(3, "agent.input.submitted", map[string]any{"session_pending_input_count": 1, "raw": strings.Repeat("x", 512)}),
		testEventWithPayload(4, "agent.permission.requested", map[string]any{"session_pending_permission_count": 1, "raw": strings.Repeat("y", 800)}),
	}
	// An unpageable first event still needs the same marker as legacy forward pages.
	first := boundedEventResponses(events, false, 1)
	if len(first) != 1 || string(first[0].Payload) != `{"_gorchestra_window_truncated":true}` {
		t.Fatalf("unexpected compacted forward page: %#v", first)
	}
	// A budget smaller than the event envelopes must still terminate.
	got := boundedEventResponses(events, true, 1)
	if len(got) != len(events) || !bytes.Equal(got[1].Payload, events[1].Payload) ||
		string(got[2].Payload) != `{"_gorchestra_window_truncated":true}` ||
		!bytes.Contains(got[3].Payload, []byte(`"session_pending_permission_count":1`)) {
		t.Fatalf("unexpected compacted turn: %#v", got)
	}
}
