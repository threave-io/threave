package store

import (
	"context"
	"testing"
)

func TestTelegramFinalText(t *testing.T) {
	ctx := context.Background()
	db := newTestStore(t, ctx)
	session := createTestSession(t, ctx, db)
	appendTestEvent(t, ctx, db, session.ID, `{"run_id":"r","text":"working"}`)
	appendTestEvent(t, ctx, db, session.ID, `{"run_id":"r","text":"done"}`)
	appendTestEvent(t, ctx, db, session.ID, `{"run_id":"other","text":"private"}`)
	empty := appendTestEvent(t, ctx, db, session.ID, `{"run_id":"r","text":""}`)
	for seq, want := range map[int64]string{empty.Seq: "done", empty.Seq + 1: ""} {
		got, err := db.TelegramFinalText(ctx, session.ID, "r", seq)
		if err != nil || got != want {
			t.Fatalf("before %d: %q, %v", seq, got, err)
		}
	}
}
