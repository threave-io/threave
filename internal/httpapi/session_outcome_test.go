package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"testing"

	"github.com/threave-io/threave/internal/agents/fake"
	eventservice "github.com/threave-io/threave/internal/events"
	"github.com/threave-io/threave/internal/store"
)

func TestSessionOutcomeSequenceAcrossSnapshotsAndDismissal(t *testing.T) {
	ctx := context.Background()
	db, events, _, handler := newIntegrationAPI(t, ctx, fake.New())
	parent := createIntegrationSession(t, ctx, db)
	child := createArchiveChild(t, db, parent.ID)
	path := "/api/sessions/" + child.ID

	check := func(head, outcome, read, attention int64) {
		t.Helper()
		rec := get(handler, path)
		if rec.Code != http.StatusOK {
			t.Fatalf("get: %d %s", rec.Code, rec.Body)
		}
		var detail sessionResponse
		decodeJSON(t, rec, &detail)
		rec = get(handler, "/api/sessions")
		if rec.Code != http.StatusOK {
			t.Fatalf("list: %d %s", rec.Code, rec.Body)
		}
		var list listSessionsResponse
		decodeJSON(t, rec, &list)
		for _, response := range list.Sessions {
			if response.ID == child.ID {
				for label, summary := range map[string]sessionResponse{"detail": detail, "tree": response} {
					if summary.LastOutcomeSeq == nil || *summary.LastOutcomeSeq != outcome ||
						summary.LastEventSeq != head || summary.ReadSeq != read || summary.NotificationAttentionSeq != attention {
						t.Fatalf("%s: want head/outcome/read/attention %d/%d/%d/%d, got %+v", label, head, outcome, read, attention, summary)
					}
				}
				return
			}
		}
		t.Fatal("child missing from tree snapshot")
	}
	appendEvent := func(typ string, status store.EventStatus) int64 {
		t.Helper()
		event, err := events.Append(ctx, eventservice.AppendParams{
			SessionID: child.ID, Type: typ, Role: "assistant", Status: status, Payload: json.RawMessage("{}"),
		})
		if err != nil {
			t.Fatal(err)
		}
		return event.Seq
	}

	mark := func(seq int64, typ string) {
		t.Helper()
		if err := db.MarkNotificationAttention(ctx, store.MarkNotificationAttentionParams{
			SessionID: child.ID, Seq: seq, EventType: typ,
		}); err != nil {
			t.Fatal(err)
		}
	}

	check(0, 0, 0, 0)
	completed := appendEvent("agent.run.completed", store.EventStatusCompleted)
	mark(completed, "agent.run.completed")
	check(completed, completed, 0, completed)
	rec := postJSON(handler, "/api/sessions/read", fmt.Sprintf(`{"session_id":%q,"seq":%d}`, child.ID, completed))
	if rec.Code != http.StatusOK {
		t.Fatalf("dismiss: %d %s", rec.Code, rec.Body)
	}
	rec = patchJSON(handler, path, `{"pinned":true}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("pin: %d %s", rec.Code, rec.Body)
	}
	check(completed+1, completed, completed, 0)
	cancelled := appendEvent("agent.run.cancelled", store.EventStatusCancelled)
	check(cancelled, completed, completed, 0)
	failed := appendEvent("agent.run.failed", store.EventStatusFailed)
	mark(failed, "agent.run.failed")
	rec = postJSON(handler, "/api/sessions/read", fmt.Sprintf(`{"session_id":%q,"seq":%d}`, child.ID, completed))
	if rec.Code != http.StatusOK {
		t.Fatalf("repeat older dismissal: %d %s", rec.Code, rec.Body)
	}
	check(failed, failed, completed, failed)
}
