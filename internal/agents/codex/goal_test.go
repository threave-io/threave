package codex

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/threave-io/threave/internal/agents"
)

func TestNativeGoalCompletionAndCleanup(t *testing.T) {
	cleared := filepath.Join(t.TempDir(), "cleared")
	t.Setenv("THREAVE_TEST_GOAL_CLEARED", cleared)
	recorder := newEventRecorder()
	result, err := fakeAppServerAgent(t, "goal").RunGoal(context.Background(),
		agents.AgentInput{Message: "  Run tests  ", Workdir: t.TempDir()}, recorder.emit)
	if err != nil || result.Status != "completed" || result.Evidence != "All tests passed" {
		t.Fatalf("goal = %+v, %v", result, err)
	}
	if _, err := os.Stat(cleared); err != nil {
		t.Fatal(err)
	}
	assertTerminalCount(t, recorder.snapshot(), 1)
}

func TestNativeGoalCancelClearsGoal(t *testing.T) {
	cleared := filepath.Join(t.TempDir(), "cleared")
	t.Setenv("THREAVE_TEST_GOAL_CLEARED", cleared)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	_, err := fakeAppServerAgent(t, "goal-cancel").RunGoal(ctx,
		agents.AgentInput{Message: "  Run tests  ", Workdir: t.TempDir()},
		func(_ context.Context, event agents.AgentEvent) error {
			if event.Type == "agent.status.started" {
				cancel()
			}
			return nil
		})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("expected cancellation, got %v", err)
	}
	if _, err := os.Stat(cleared); err != nil {
		t.Fatal(err)
	}
}

func TestNativeGoalUnavailableBeforeEmitting(t *testing.T) {
	recorder := newEventRecorder()
	_, err := fakeAppServerAgent(t, "unsupported").RunGoal(context.Background(),
		agents.AgentInput{Message: "Run tests", Workdir: t.TempDir()}, recorder.emit)
	if !errors.Is(err, agents.ErrGoalUnsupported) || len(recorder.snapshot()) != 0 {
		t.Fatalf("unsupported = %v, events: %v", err, recorder.snapshot())
	}
}

func TestNativeGoalCompletionRequiresEvidence(t *testing.T) {
	result, err := nativeGoalResult("complete", " ")
	if err != nil || result.Status != "blocked" || result.Evidence == "" {
		t.Fatalf("goal = %+v, %v", result, err)
	}
}

type nativeGoalSteeringBroker chan func(context.Context, agents.SteeringInput) error

func (b nativeGoalSteeringBroker) RegisterSteering(_ context.Context, _, _ string, deliver func(context.Context, agents.SteeringInput) error) (func(), error) {
	b <- deliver
	return func() {}, nil
}

func TestNativeGoalSteeringUsesAutomaticTurn(t *testing.T) {
	broker := make(nativeGoalSteeringBroker, 1)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	agent := fakeAppServerAgent(t, "goal-steer")
	input := agents.AgentInput{Message: "  Run tests  ", Workdir: t.TempDir(), Steering: broker}
	done := make(chan error, 1)
	go func() {
		result, err := agent.RunGoal(ctx, input, newEventRecorder().emit)
		if err == nil && (result.Status != "completed" || result.Evidence != "Ran the requested tests") {
			err = fmt.Errorf("unexpected goal result: %+v", result)
		}
		done <- err
	}()
	select {
	case steer := <-broker:
		if err := steer(ctx, agents.SteeringInput{Message: "Actually focus on the tests"}); err != nil {
			t.Fatal(err)
		}
	case <-ctx.Done():
		t.Fatal("native turn never registered steering")
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
}

func TestNativeGoalClearsStaleGoalBeforeResume(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	result, err := fakeAppServerAgent(t, "goal-resume").RunGoal(ctx,
		agents.AgentInput{ProviderSessionID: "thread_fake", Message: "  Run tests  ", Workdir: t.TempDir()},
		newEventRecorder().emit)
	if err != nil || result.Status != "completed" {
		t.Fatalf("goal = %+v, %v", result, err)
	}
}
