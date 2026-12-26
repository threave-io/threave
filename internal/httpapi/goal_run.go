package httpapi

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/threave-io/threave/internal/agents"
	"github.com/threave-io/threave/internal/store"
)

const maxGoalTurns = 5

const goalInstructions = `This is an explicitly started Threave goal. Work toward the objective, then verify each requirement. Respect user input, permissions and any blockers. End your final response with exactly one of these lines, replacing the description with specific evidence:
Goal completed: checks performed and observed results
Goal blocked: what prevents further progress or requires user input
Goal continue: progress made and the remaining actionable step
Only report completion with evidence. Request continuation only if you made progress and can safely proceed without user input.`

func assessGoal(text string) agents.GoalResult {
	text = strings.TrimSpace(text)
	line := strings.TrimSpace(text[strings.LastIndexByte(text, '\n')+1:])
	key, evidence, _ := strings.Cut(line, ":")
	evidence = strings.TrimSpace(evidence)
	switch key {
	case "Goal completed", "Goal blocked", "Goal continue":
		if evidence != "" {
			return agents.GoalResult{Status: strings.TrimPrefix(key, "Goal "), Evidence: evidence}
		}
	}
	return agents.GoalResult{Status: "blocked", Evidence: "No verifiable goal assessment was provided. Review the last response before resuming."}
}

// A goal owns one registered run across turns. Only the last provider completion
// can close that run, trigger notifications and release queued messages.
func (api API) runGoal(ctx context.Context, agent agents.Agent, input agents.AgentInput, emit agents.EmitFunc, revision int64) error {
	result, terminal, runErr := api.goalTurns(ctx, agent, input, emit, revision)
	if ctx.Err() != nil {
		runErr = ctx.Err()
	}
	kind := store.EventTypeGoalBlocked
	fields := map[string]any{"run_id": input.RunID}
	switch {
	case errors.Is(runErr, context.Canceled) || result.Status == "paused" && runErr == nil:
		kind = store.EventTypeGoalPaused
		fields["reason"] = result.Evidence
	case runErr != nil:
		fields["blocked_reason"] = "The run failed. Review the error before resuming."
	case result.Status == "completed" && strings.TrimSpace(result.Evidence) != "":
		kind = store.EventTypeGoalCompleted
		fields["evidence"] = result.Evidence
	default:
		if strings.TrimSpace(result.Evidence) == "" {
			result.Evidence = "Completion was not verified. Review the run before resuming."
		}
		fields["blocked_reason"] = result.Evidence
	}
	_, err := api.appendGoal(context.WithoutCancel(ctx), input.SessionID, kind, revision, fields)
	// A concurrent pause, edit or clear superseded the run.
	if errors.Is(err, store.ErrGoalConflict) {
		return context.Canceled
	}
	if err != nil {
		return fmt.Errorf("persist goal outcome: %w", err)
	}
	if runErr != nil {
		return runErr
	}
	if terminal.Type == "" {
		terminal = agents.AgentEvent{Type: "agent.run.completed", Role: "assistant", Status: "completed", Payload: map[string]any{"agent_type": agent.Type()}}
	}

	payload, _ := terminal.Payload.(map[string]any)
	if payload == nil {
		payload = map[string]any{}
	}
	payload["goal_status"] = strings.TrimPrefix(kind, "session.goal.")
	terminal.Payload = payload
	return emit(context.WithoutCancel(ctx), terminal)
}

func (api API) goalTurns(ctx context.Context, agent agents.Agent, input agents.AgentInput, emit agents.EmitFunc, revision int64) (agents.GoalResult, agents.AgentEvent, error) {
	var result agents.GoalResult
	var terminal agents.AgentEvent
	options, _ := input.Metadata[agent.Type()+"_options"].(map[string]any)
	planning, _ := options["planning_mode"].(bool)
	native, hasNative := agent.(agents.GoalRunner)
	objective := input.Message
	seen := map[string]bool{}
	for turn := 1; turn <= maxGoalTurns; turn++ {
		if err := ctx.Err(); err != nil {
			return result, terminal, err
		}
		current, err := api.store.GetGoal(ctx, input.SessionID)
		if errors.Is(err, store.ErrNotFound) || err == nil && (current.Revision != revision || current.Status != store.GoalStatusActive) {
			return result, terminal, context.Canceled
		}
		if err != nil {
			return result, terminal, err
		}
		terminal = agents.AgentEvent{}
		var final string
		capture := func(ctx context.Context, event agents.AgentEvent) error {
			switch event.Type {
			case "agent.run.completed", "agent.run.failed", "agent.run.cancelled":
				terminal = event
				return nil
			case "agent.message.completed":
				payload, _ := event.Payload.(map[string]any)
				final, _ = payload["text"].(string)
			}
			return emit(ctx, event)
		}
		if planning {
			input.Message = "Propose a plan for this goal and stop for approval before implementation.\n\n" + objective
			err = agent.Run(ctx, input, capture)
			result = agents.GoalResult{Status: "paused", Evidence: "Review the plan and turn off Plan before resuming."}
		} else {
			if hasNative {
				result, err = native.RunGoal(ctx, input, capture)
				if errors.Is(err, agents.ErrGoalUnsupported) {
					hasNative = false
				}
			}
			if !hasNative {
				prompt := input

				if turn > 1 {
					prompt.Message = fmt.Sprintf("Continue this goal (turn %d of %d).\n\n%s\n\nPrevious progress: %s", turn, maxGoalTurns, objective, result.Evidence)
				}
				// Some adapters omit runtime context. Keep the assessment request
				// in the provider message and out of the persisted user message.
				prompt.Message = goalInstructions + "\n\n" + prompt.Message
				err = agent.Run(ctx, prompt, capture)
				result = assessGoal(final)
			}
		}
		if err != nil {
			return result, terminal, err
		}
		switch terminal.Type {
		case "agent.run.cancelled":
			return result, terminal, context.Canceled
		case "agent.run.failed":
			return result, terminal, errors.New("provider reported a failed goal turn")
		}
		session, err := api.store.GetSession(ctx, input.SessionID)
		if err != nil {
			return result, terminal, err
		}
		if session.PendingInputCount > 0 || session.PendingPermissionCount > 0 {
			return agents.GoalResult{Status: "blocked", Evidence: "The agent needs input or permission."}, terminal, nil
		}
		if result.Status != "continue" {
			return result, terminal, nil
		}
		progress := strings.TrimSpace(result.Evidence)
		if progress == "" || seen[progress] {
			return agents.GoalResult{Status: "blocked", Evidence: "The agent reported no new progress."}, terminal, nil
		}
		seen[progress] = true
		if turn == maxGoalTurns {
			break
		}
		input.ProviderSessionID = session.ProviderSessionID
		input.Context = ""
		input.Workdir = sessionWorkspacePath(session, api.workdir)
		if err := emit(ctx, agents.AgentEvent{Type: "agent.goal.checkpoint", Role: "system", Status: "completed", Payload: map[string]any{"turn": turn, "text": progress}}); err != nil {
			return result, terminal, err
		}
	}
	return agents.GoalResult{Status: "blocked", Evidence: fmt.Sprintf("Reached the %d-turn limit. Review progress before resuming.", maxGoalTurns)}, terminal, nil
}
