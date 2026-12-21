package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"testing"
	"time"
)

func TestGoalProjectionLifecycle(t *testing.T) {
	ctx := context.Background()
	db := newTestStore(t, ctx)
	session := createTestSession(t, ctx, db)
	var revision int64
	var createdAt time.Time

	if _, err := db.GetGoal(ctx, session.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("missing goal error = %v", err)
	}
	steps := []struct {
		eventType, status, objective, blockedReason string
	}{
		{EventTypeGoalCreated, GoalStatusSaved, "Initial objective", ""},
		{EventTypeGoalStarted, GoalStatusActive, "", ""},
		{EventTypeGoalPaused, GoalStatusPaused, "", ""},
		{EventTypeGoalResumed, GoalStatusActive, "", ""},
		{EventTypeGoalBlocked, GoalStatusBlocked, "", "Needs input"},
		{EventTypeGoalResumed, GoalStatusActive, "", ""},
		{EventTypeGoalCompleted, GoalStatusCompleted, "", ""},
		{EventTypeGoalStarted, GoalStatusActive, "", ""},
		{EventTypeGoalUpdated, GoalStatusSaved, "Revised objective", ""},
		{EventTypeGoalCleared, "", "", ""},
		{EventTypeGoalCreated, GoalStatusSaved, "New objective", ""},
	}
	var objective string
	for _, step := range steps {
		event, err := db.AppendEvent(ctx, goalEventParams(session.ID, step.eventType, revision, step.objective, step.blockedReason))
		if err != nil {
			t.Fatalf("append %s: %v", step.eventType, err)
		}
		revision = event.Seq
		goal, err := db.GetGoal(ctx, session.ID)
		if step.eventType == EventTypeGoalCleared {
			if !errors.Is(err, ErrNotFound) {
				t.Fatalf("get cleared goal: %v", err)
			}
			revision = 0
			continue
		}
		if step.eventType == EventTypeGoalCreated {
			createdAt = event.CreatedAt
		}
		if step.objective != "" {
			objective = step.objective
		}
		if err != nil || goal.SessionID != session.ID || goal.Status != step.status || goal.Objective != objective ||
			goal.Revision != event.Seq || goal.LastEventSeq != event.Seq || goal.BlockedReason != step.blockedReason ||
			!goal.CreatedAt.Equal(createdAt) || !goal.UpdatedAt.Equal(event.CreatedAt) {
			t.Fatalf("get projected %s: goal=%#v err=%v", step.eventType, goal, err)
		}
		if step.status == GoalStatusCompleted {
			if goal.CompletedAt == nil || !goal.CompletedAt.Equal(event.CreatedAt) {
				t.Fatalf("completed goal completion time = %v, want %v", goal.CompletedAt, event.CreatedAt)
			}
		} else if goal.CompletedAt != nil {
			t.Fatalf("%s goal completion time = %v", step.status, goal.CompletedAt)
		}
		active, err := db.ActiveGoals(ctx)
		if err != nil || (step.status == GoalStatusActive && (len(active) != 1 || active[0].Revision != revision)) ||
			(step.status != GoalStatusActive && len(active) != 0) {
			t.Fatalf("active goals after %s: goals=%#v err=%v", step.eventType, active, err)
		}
	}
	history, err := db.ListEvents(ctx, session.ID, 0, len(steps))
	if err != nil || len(history) != len(steps) {
		t.Fatalf("goal history: events=%#v err=%v", history, err)
	}
}

func TestGoalProjectionRejectsConflictsAndRollsBack(t *testing.T) {
	ctx := context.Background()
	db := newTestStore(t, ctx)
	session := createTestSession(t, ctx, db)
	const objective = "Original objective"
	created, err := db.AppendEvent(ctx, goalEventParams(session.ID, EventTypeGoalCreated, 0, objective, ""))
	if err != nil {
		t.Fatal(err)
	}

	badAction := goalEventParams(session.ID, EventTypeGoalUpdated, created.Seq, "Must roll back", "")
	badAction.SessionAction = &SessionActionMutation{QueueItemID: "missing"}
	malformed := goalEventParams(session.ID, EventTypeGoalUpdated, created.Seq, objective, "")
	malformed.Payload = json.RawMessage(`{"objective":"Missing revision"}`)
	for _, test := range []struct {
		name   string
		params AppendEventParams
		want   error
	}{
		{"already exists", goalEventParams(session.ID, EventTypeGoalCreated, 0, objective, ""), ErrGoalConflict},
		{"stale revision", goalEventParams(session.ID, EventTypeGoalUpdated, created.Seq+1, "Stale", ""), ErrGoalConflict},
		{"invalid transition", goalEventParams(session.ID, EventTypeGoalPaused, created.Seq, "", ""), ErrGoalConflict},
		{"blank objective", goalEventParams(session.ID, EventTypeGoalUpdated, created.Seq, " \n ", ""), ErrInvalidArgument},
		{"missing revision", malformed, ErrInvalidArgument},
		{"failed session action", badAction, ErrInvalidArgument},
	} {
		t.Run(test.name, func(t *testing.T) {
			if _, err := db.AppendEvent(ctx, test.params); !errors.Is(err, test.want) {
				t.Fatalf("append rejected goal change: got %v, want %v", err, test.want)
			}
		})
	}

	if _, err := db.ArchiveSession(ctx, ArchiveSessionParams{ID: session.ID}); err != nil {
		t.Fatal(err)
	}
	if _, err := db.AppendEvent(ctx, goalEventParams(session.ID, EventTypeGoalCleared, created.Seq, "", "")); !errors.Is(err, ErrInvalidArgument) {
		t.Fatalf("append goal change to archived session: %v", err)
	}
	goal, err := db.GetGoal(ctx, session.ID)
	if err != nil || goal.Revision != created.Seq || goal.Objective != objective || goal.Status != GoalStatusSaved {
		t.Fatalf("goal after rejected changes: goal=%#v err=%v", goal, err)
	}
	history, err := db.ListEvents(ctx, session.ID, 0, 20)
	if err != nil || len(history) != 1 || history[0].ID != created.ID {
		t.Fatalf("history after rejected changes: events=%#v err=%v", history, err)
	}
}

func TestGoalCreateRejectsSequenceBeforeLastClear(t *testing.T) {
	ctx := context.Background()
	db := newTestStore(t, ctx)
	session := createTestSession(t, ctx, db)
	staleSeq, err := db.ReserveEventSequences(ctx, session.ID, 1)
	if err != nil {
		t.Fatal(err)
	}
	create := goalEventParams(session.ID, EventTypeGoalCreated, 0, "Objective", "")
	created, err := db.AppendEvent(ctx, create)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.AppendEvent(ctx, goalEventParams(session.ID, EventTypeGoalCleared, created.Seq, "", "")); err != nil {
		t.Fatal(err)
	}
	create.Seq = staleSeq
	if _, err := db.AppendEvent(ctx, create); !errors.Is(err, ErrGoalConflict) {
		t.Fatalf("append out-of-order goal creation: %v", err)
	}
	if _, err := db.GetGoal(ctx, session.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("get goal after out-of-order creation: %v", err)
	}
}

func TestGoalMigrationPreservesInstructionHistoryAndSessionPins(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "pre-goals.db")
	conn, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	legacy := &Store{db: conn, now: func() time.Time { return time.Now().UTC() }}
	if _, err := conn.ExecContext(ctx, schemaMigrationsSQL); err != nil {
		t.Fatal(err)
	}
	migrations, err := loadMigrations()
	if err != nil {
		t.Fatal(err)
	}
	for _, migration := range migrations {
		if migration.version >= 41 {
			break
		}
		if err := legacy.applyMigration(ctx, migration); err != nil {
			t.Fatal(err)
		}
	}

	session := createTestSession(t, ctx, legacy)
	message, err := legacy.AppendEvent(ctx, AppendEventParams{
		SessionID: session.ID, Type: "user.message.completed", Role: "user",
		Status: EventStatusCompleted, Payload: json.RawMessage(`{"text":"Historical instruction"}`),
	})
	if err != nil {
		t.Fatal(err)
	}
	instruction, err := legacy.AppendEvent(ctx, AppendEventParams{
		SessionID: session.ID, Type: "session.instruction_pinned", Role: "system",
		Status: EventStatusCompleted, Payload: json.RawMessage(fmt.Sprintf(`{"message_seq":%d}`, message.Seq)),
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := conn.ExecContext(ctx, `INSERT INTO session_instruction_pins (session_id, message_seq, pin_seq) VALUES (?, ?, ?)`,
		session.ID, message.Seq, instruction.Seq); err != nil {
		t.Fatal(err)
	}
	if _, err := legacy.UpdateSessionPin(ctx, UpdateSessionPinParams{ID: session.ID, Pinned: true}); err != nil {
		t.Fatal(err)
	}
	if err := conn.Close(); err != nil {
		t.Fatal(err)
	}

	db, err := Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var legacyTables int
	if err := db.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM sqlite_schema WHERE name = 'session_instruction_pins'`).Scan(&legacyTables); err != nil || legacyTables != 0 {
		t.Fatalf("instruction pin table count = %d, err = %v", legacyTables, err)
	}
	if _, err := db.GetGoal(ctx, session.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("get initial goal: %v", err)
	}
	reloaded, err := db.GetSession(ctx, session.ID)
	if err != nil || reloaded.PinnedAt == nil {
		t.Fatalf("reload pinned session: session=%#v err=%v", reloaded, err)
	}
	history, err := db.ListEvents(ctx, session.ID, 0, 10)
	if err != nil || len(history) != 2 || history[0].ID != message.ID || history[1].ID != instruction.ID {
		t.Fatalf("migration history: events=%#v err=%v", history, err)
	}
}

func goalEventParams(sessionID, eventType string, revision int64, objective, blockedReason string) AppendEventParams {
	payload, _ := json.Marshal(goalChange{Revision: &revision, Objective: objective, BlockedReason: blockedReason})
	return AppendEventParams{
		SessionID: sessionID, Type: eventType, Role: "system", Status: EventStatusCompleted, Payload: payload,
	}
}
