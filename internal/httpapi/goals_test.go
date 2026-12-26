package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/threave-io/threave/internal/agents"
	"github.com/threave-io/threave/internal/store"
)

func (*fakeHTTPStore) GetGoal(context.Context, string) (store.Goal, error) {
	return store.Goal{}, store.ErrNotFound
}

func saveTestGoal(t *testing.T, handler http.Handler, path string) store.Goal {
	t.Helper()
	rec := putJSON(handler, path, `{"objective":"Check the migration","revision":0}`)
	var response struct{ Goal store.Goal }
	if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &response) != nil || response.Goal.Status != "saved" || response.Goal.Revision == 0 {
		t.Fatalf("save %d: %s", rec.Code, rec.Body)
	}
	return response.Goal
}

func transitionTestGoal(t *testing.T, handler http.Handler, path, op string, revision int64) store.Goal {
	t.Helper()
	rec := postJSON(handler, path+"/"+op, fmt.Sprintf(`{"revision":%d}`, revision))
	var response struct{ Goal store.Goal }
	if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &response) != nil {
		t.Fatalf("%s %d: %s", op, rec.Code, rec.Body)
	}
	return response.Goal
}

func TestGoalLifecycleAndRevision(t *testing.T) {
	ctx := context.Background()
	agent := newBlockingAgent()
	defer agent.release()
	db, _, runs, handler := newIntegrationAPI(t, ctx, agent)
	session := commandSession(t, db, agent.Type(), "")
	base := "/api/sessions/" + session.ID
	path := base + "/goal"
	if rec := get(handler, path); rec.Code != 200 || !strings.Contains(rec.Body.String(), `"goal":null`) {
		t.Fatal(rec.Body.String())
	}
	if rec := get(handler, base+"/instructions"); rec.Code != 404 {
		t.Fatalf("retired endpoint %d", rec.Code)
	}
	goal := saveTestGoal(t, handler, path)
	if rec := get(handler, base); !strings.Contains(rec.Body.String(), goal.Objective) || runs.Active(session.ID) {
		t.Fatalf("unexpected session detail %s", rec.Body)
	}
	if rec := putJSON(handler, path, `{"objective":"overwrite","revision":0}`); rec.Code != 409 {
		t.Fatal(rec.Code)
	}
	active := transitionTestGoal(t, handler, path, "start", goal.Revision)
	input := nextCommandTestInput(t, agent)
	if !strings.HasSuffix(input.Message, goal.Objective) || !strings.Contains(input.Message, goalInstructions) || active.Status != "active" {
		t.Fatal(input.Message, active)
	}
	if rec := postJSON(handler, path+"/start", fmt.Sprintf(`{"revision":%d}`, active.Revision)); rec.Code != 409 {
		t.Fatal(rec.Code)
	}
	paused := transitionTestGoal(t, handler, path, "pause", active.Revision)
	waitFor(t, func() bool { return !runs.Active(session.ID) })
	if paused.Status != "paused" {
		t.Fatal(paused)
	}
	resumed := transitionTestGoal(t, handler, path, "resume", paused.Revision)
	nextCommandTestInput(t, agent)
	rec := putJSON(handler, path, fmt.Sprintf(`{"revision":%d,"objective":"Revised"}`, resumed.Revision))
	if rec.Code != 200 {
		t.Fatal(rec.Body)
	}
	waitFor(t, func() bool { return !runs.Active(session.ID) })
	updated, err := db.GetGoal(ctx, session.ID)
	if err != nil || updated.Status != "saved" || updated.Objective != "Revised" {
		t.Fatal(updated, err)
	}
	if rec := deleteRequest(handler, fmt.Sprintf("%s?revision=%d", path, updated.Revision)); rec.Code != 200 {
		t.Fatal(rec.Code, rec.Body)
	}
	if _, err := db.GetGoal(ctx, session.ID); !errors.Is(err, store.ErrNotFound) {
		t.Fatal(err)
	}
}

type goalTestAgent struct {
	nativeCalls, fallbackCalls int
	mode                       string
}

func (a *goalTestAgent) Type() string { return "codex" }
func (a *goalTestAgent) RunGoal(ctx context.Context, input agents.AgentInput, emit agents.EmitFunc) (agents.GoalResult, error) {
	a.nativeCalls++
	switch a.mode {
	case "native":
		return agents.GoalResult{Status: "completed", Evidence: "verified migration"}, nil
	case "failure":
		return agents.GoalResult{}, errors.New("provider error")
	case "stall":
		return agents.GoalResult{Status: "continue", Evidence: "same"}, nil
	case "limit":
		return agents.GoalResult{Status: "continue", Evidence: fmt.Sprint(a.nativeCalls)}, nil
	case "missing":
		return agents.GoalResult{Status: "completed"}, nil
	}
	return agents.GoalResult{}, agents.ErrGoalUnsupported
}
func (a *goalTestAgent) Run(ctx context.Context, input agents.AgentInput, emit agents.EmitFunc) error {
	a.fallbackCalls++
	if a.mode == "plan" && !strings.Contains(input.Message, "stop for approval") {
		return errors.New("missing plan instruction")
	}
	text := "Goal continue: migrated first table"
	if a.fallbackCalls > 1 {
		if input.Context != "" || input.ProviderSessionID != "thread" || !strings.Contains(input.Message, "migrated first table") {
			return errors.New("lost progress")
		}
		text = "Goal completed: checked both tables"
	}
	if a.mode == "fallback" && a.fallbackCalls == 1 {
		if !strings.Contains(input.Context, "This session is running inside Threave") {
			return errors.New("missing introduction")
		}
		if err := emit(ctx, agents.AgentEvent{Type: "agent.run.started", Role: "assistant", Status: "started", Payload: map[string]any{
			"provider": "codex", "provider_event_type": "thread/start", "thread_id": "thread",
		}}); err != nil {
			return err
		}
		return emit(ctx, agents.AgentEvent{Type: "agent.message.completed", Role: "assistant", Status: "completed", Payload: map[string]any{"text": text}})
	}
	return (finalResponseAgent{text: text}).Run(ctx, input, emit)
}

func TestGoalRunOutcomes(t *testing.T) {
	for _, tc := range []struct {
		mode, status     string
		native, fallback int
	}{
		{"native", "completed", 1, 0}, {"failure", "blocked", 1, 0}, {"stall", "blocked", 2, 0}, {"limit", "blocked", maxGoalTurns, 0}, {"missing", "blocked", 1, 0}, {"fallback", "completed", 1, 2}, {"plan", "paused", 0, 1},
	} {
		t.Run(tc.mode, func(t *testing.T) {
			ctx := context.Background()
			agent := &goalTestAgent{mode: tc.mode}
			db, _, runs, handler := newIntegrationAPI(t, ctx, agent)
			thread := "thread"
			if tc.mode == "fallback" {
				thread = ""
			}
			session := commandSession(t, db, agent.Type(), thread)
			if tc.mode == "plan" {
				_, err := db.UpdateSessionAgentOptions(ctx, store.UpdateSessionAgentOptionsParams{ID: session.ID, AgentOptions: json.RawMessage(`{"codex":{"planning_mode":true}}`)})
				if err != nil {
					t.Fatal(err)
				}
			}
			path := "/api/sessions/" + session.ID + "/goal"
			saved := saveTestGoal(t, handler, path)
			transitionTestGoal(t, handler, path, "start", saved.Revision)
			waitFor(t, func() bool { return !runs.Active(session.ID) })
			goal, err := db.GetGoal(ctx, session.ID)
			if err != nil || goal.Status != tc.status || agent.nativeCalls != tc.native || agent.fallbackCalls != tc.fallback {
				t.Fatalf("goal=%+v agent=%+v err=%v", goal, agent, err)
			}
			var terminals, messages int
			for _, e := range listIntegrationEvents(t, ctx, db, session.ID) {
				if isTerminalRunEvent(e.Type) {
					terminals++
					if tc.mode == "failure" && e.Type != "agent.run.failed" {
						t.Fatal(e.Type)
					}
				}
				if e.Type == "user.message.completed" {
					messages++
				}
			}
			if terminals != 1 || messages != 1 {
				t.Fatalf("terminals=%d messages=%d", terminals, messages)
			}
		})
	}
}
