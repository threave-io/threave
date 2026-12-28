package store

import (
	"context"
	"errors"
	"testing"
)

func TestArchiveChildAtomicGuards(t *testing.T) {
	ctx := context.Background()
	for _, change := range []string{"missing", "moved", "stale event", "running", "pending input", "pending permission", "already archived", "restored descendant behind archived ancestor"} {
		t.Run(change, func(t *testing.T) {
			db := newTestStore(t, ctx)
			parent := createTestSession(t, ctx, db)
			child := createArchiveTestChild(t, db, parent.ID)
			params := ArchiveChildSessionParams{ID: child.ID, ParentSessionID: parent.ID, ExpectedLastEventSeq: child.LastEventSeq}
			switch change {
			case "missing":
				params.ID = "sess_missing"
			case "moved":
				other := createTestSession(t, ctx, db)
				if _, err := db.UpdateSessionParent(ctx, UpdateSessionParentParams{ID: child.ID, ParentSessionID: other.ID}); err != nil {
					t.Fatal(err)
				}
			case "stale event":
				appendArchiveGuardEvent(t, db, child.ID, "user.message")
			case "running":
				if _, err := db.UpdateSessionStatus(ctx, UpdateSessionStatusParams{ID: child.ID, Status: SessionStatusRunning}); err != nil {
					t.Fatal(err)
				}
			case "pending input":
				params.ExpectedLastEventSeq = appendArchiveGuardEvent(t, db, child.ID, "agent.input.requested")
			case "pending permission":
				params.ExpectedLastEventSeq = appendArchiveGuardEvent(t, db, child.ID, "agent.permission.requested")
			case "already archived":
				if _, err := db.ArchiveSession(ctx, ArchiveSessionParams{ID: child.ID}); err != nil {
					t.Fatal(err)
				}
			case "restored descendant behind archived ancestor":
				intermediary := createArchiveTestChild(t, db, child.ID)
				descendant := createArchiveTestChild(t, db, intermediary.ID)
				if _, err := db.ArchiveSession(ctx, ArchiveSessionParams{ID: intermediary.ID, DescendantIDs: []string{descendant.ID}}); err != nil {
					t.Fatal(err)
				}
				if _, err := db.RestoreSession(ctx, RestoreSessionParams{ID: descendant.ID}); err != nil {
					t.Fatal(err)
				}
			}

			if _, err := db.ArchiveChildSession(ctx, params); !errors.Is(err, ErrArchiveConflict) {
				t.Fatalf("expected atomic archive conflict, got %v", err)
			}
			got, err := db.GetSession(ctx, child.ID)
			if err != nil || (got.ArchivedAt != nil) != (change == "already archived") {
				t.Fatalf("unexpected child after rejected archive: archived=%v, err=%v", got.ArchivedAt, err)
			}
		})
	}
}

func createArchiveTestChild(t *testing.T, db *Store, parentID string) Session {
	t.Helper()
	child, err := db.CreateSession(context.Background(), CreateSessionParams{AgentType: "codex", ParentSessionID: parentID})
	if err != nil {
		t.Fatal(err)
	}
	return child
}

func appendArchiveGuardEvent(t *testing.T, db *Store, sessionID, eventType string) int64 {
	t.Helper()
	event, err := db.AppendEvent(context.Background(), AppendEventParams{
		SessionID: sessionID, Type: eventType, Role: "system", Status: EventStatusCompleted,
		Payload: []byte(`{"request_id":"archive-test"}`),
	})
	if err != nil {
		t.Fatal(err)
	}
	return event.Seq
}
