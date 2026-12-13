package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"
)

func TestChildCreationEnforcesDelegationPolicyAtomically(t *testing.T) {
	ctx := context.Background()
	db := newTestStore(t, ctx)
	parent, err := db.CreateSession(ctx, CreateSessionParams{
		AgentType: "codex", AgentOptions: json.RawMessage(`{"delegation":{"mode":"auto","max_concurrent":1}}`),
	})
	if err != nil {
		t.Fatal(err)
	}

	type result struct {
		run RunSubmission
		err error
	}
	const attempts = 8
	results := make(chan result, attempts)
	start := make(chan struct{})
	for i := range attempts {
		go func() {
			<-start
			id := fmt.Sprintf("child-%d", i)
			run, _, _, err := db.CreateRunSubmission(ctx, CreateRunSubmissionParams{
				RequestID: id, RequestHash: id, RunID: id, Prompt: "child work", AgentType: "codex",
				ParentSessionID: parent.ID, MaxActiveChildren: attempts,
			})
			results <- result{run, err}
		}()
	}
	close(start)
	var accepted []RunSubmission
	for range attempts {
		result := <-results
		if result.err == nil {
			accepted = append(accepted, result.run)
		} else if !errors.Is(result.err, ErrInvalidArgument) || !strings.Contains(result.err.Error(), "active children") {
			t.Errorf("unexpected reservation failure: %v", result.err)
		}
	}
	if len(accepted) != 1 {
		t.Fatalf("expected one reservation, got %d", len(accepted))
	}
	if _, err := db.CreateSession(ctx, CreateSessionParams{AgentType: "codex", ParentSessionID: parent.ID}); !errors.Is(err, ErrInvalidArgument) {
		t.Fatalf("idle child creation bypassed the active limit: %v", err)
	}
	if err := db.UpdateRunSubmission(ctx, accepted[0].RunID, "failed", "test release"); err != nil {
		t.Fatal(err)
	}
	if _, err := db.CreateSession(ctx, CreateSessionParams{AgentType: "codex", ParentSessionID: parent.ID}); err != nil {
		t.Fatalf("reservation did not release capacity: %v", err)
	}
}
