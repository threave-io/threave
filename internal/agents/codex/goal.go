package codex

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/threave-io/threave/internal/agents"
)

const (
	goalRunLimit    = 10 * time.Minute
	goalTokenBudget = 50000
	goalProbeThread = "00000000-0000-4000-8000-000000000000"
)

var _ agents.GoalRunner = (*Agent)(nil)

type goalTurn struct {
	input        agents.AgentInput
	unregister   func()
	evidence     string
	finishedTurn string
	cleaning     bool
}

func (a *Agent) RunGoal(ctx context.Context, input agents.AgentInput, emit agents.EmitFunc) (result agents.GoalResult, err error) {
	if runOptionsFromMetadata(input.Metadata).PlanningMode || agentAction(input.Action) != agents.AgentActionMessage ||
		len(input.Attachments) != 0 || len(input.Skills) != 0 {
		return result, agents.ErrGoalUnsupported
	}
	if strings.TrimSpace(input.Message) == "" {
		return result, errors.New("codex goal objective is empty")
	}

	runCtx, cancel := context.WithTimeout(ctx, goalRunLimit)
	defer cancel()
	r, workdir, err := a.openRun(runCtx, input, func(context.Context, agents.AgentEvent) error { return nil })
	if err != nil {
		return result, err
	}
	defer r.stopServer()
	hardStop := context.AfterFunc(runCtx, func() {
		if _, stopped := r.process.waitTimeout(3 * a.interruptGrace); !stopped {
			r.process.kill()
		}
	})
	defer hardStop()
	r.initAsyncInput()
	defer r.closeAsyncInput()
	if err := r.initialize(runCtx); err != nil {
		return result, err
	}
	probeID := r.providerSessionID
	if probeID == "" {
		probeID = goalProbeThread
	}
	response, err := r.goalRequest(runCtx, "thread/goal/get", map[string]any{"threadId": probeID}, true)
	if err != nil {
		return result, err
	}
	if failure := response.Error; failure != nil {
		if goalUnavailable(failure) {
			return result, agents.ErrGoalUnsupported
		}
		if probeID != goalProbeThread || !strings.Contains(failure.Message, "thread not found: "+goalProbeThread) {
			return result, goalRPCError("thread/goal/get", failure)
		}
	}

	r.goal = &goalTurn{input: input}
	r.emit = emit
	r.normalizer = newNormalizer()
	if r.providerSessionID != "" {
		// Clear before loading the thread in case a previous process died mid-goal.
		if stringAt(response.Result, "goal", "status") != "" {
			if err := r.clearGoal(runCtx, probeID); err != nil {
				return result, err
			}
		}
		err = r.resumeThread(runCtx, probeID, workdir)
	} else {
		err = r.startThread(runCtx, workdir)
	}
	if err != nil {
		return result, err
	}

	threadID := r.getThreadID()
	defer func() {
		r.goal.cleaning = true
		if r.goal.unregister != nil {
			r.goal.unregister()
		}
		cleanupCtx, stop := context.WithTimeout(context.WithoutCancel(ctx), 2*a.interruptGrace)
		defer stop()
		err = errors.Join(err, r.cleanupGoal(cleanupCtx, threadID))
	}()
	_, err = r.goalRequest(runCtx, "thread/goal/set", map[string]any{
		"threadId": threadID, "objective": input.Message, "status": "active",
		"origin": "user", "tokenBudget": goalTokenBudget,
	}, false)
	if err != nil {
		return result, err
	}
	if err = r.awaitTerminal(runCtx); err != nil {
		if ctx.Err() == nil && errors.Is(runCtx.Err(), context.DeadlineExceeded) {
			return agents.GoalResult{Status: "paused", Evidence: "Codex goal reached its time limit"}, nil
		}
		return result, err
	}
	response, err = r.goalRequest(runCtx, "thread/goal/get", map[string]any{"threadId": threadID}, false)
	if err != nil {
		return result, err
	}
	if response.Error != nil {
		return result, goalRPCError("thread/goal/get", response.Error)
	}
	return nativeGoalResult(stringAt(response.Result, "goal", "status"), r.goal.evidence)
}

func nativeGoalResult(status, evidence string) (agents.GoalResult, error) {
	result := agents.GoalResult{Evidence: evidence}
	switch status {
	case "complete":
		if strings.TrimSpace(evidence) != "" {
			result.Status = "completed"
		} else {
			result.Status = "blocked"
			result.Evidence = "Codex marked the goal complete without reporting evidence"
		}
	case "paused":
		result.Status = "paused"
	case "active":
		result.Status = "continue"
	case "blocked", "usageLimited", "budgetLimited":
		result.Status = "blocked"
		if result.Evidence == "" {
			result.Evidence = "Codex goal status: " + status
		}
	case "":
		result.Status = "blocked"
		result.Evidence = "Codex cleared the native goal during the turn"
	default:
		return agents.GoalResult{}, fmt.Errorf("unknown Codex goal status %q", status)
	}
	return result, nil
}

func (r *appServerRun) applyGoalThreadOptions(params map[string]any, workdir string) {
	if r.goal == nil {
		return
	}
	params["runtimeWorkspaceRoots"] = []string{workdir}
	if r.options.Model != "" {
		params["model"] = r.options.Model
	}
	if r.options.ServiceTier != "" {
		params["serviceTier"] = r.options.ServiceTier
	}
	config := map[string]any{
		"sandbox_workspace_write": map[string]any{"network_access": r.networkAccess()},
	}
	if r.options.ReasoningEffort != "" {
		config["model_reasoning_effort"] = r.options.ReasoningEffort
	}
	params["config"] = config
	if bootstrap := (agents.AgentInput{Context: r.goal.input.Context}).ProviderMessage(); bootstrap != "" {
		params["developerInstructions"] = bootstrap
	}
}

func (r *appServerRun) observeGoalTurn(ctx context.Context, message *rpcMessage) error {
	if stringAt(message.Params, "threadId") != r.getThreadID() {
		return nil
	}
	switch message.Method {
	case "turn/started":
		turnID := stringAt(message.Params, "turn", "id")
		if turnID == "" {
			return errors.New("codex goal turn missing turn ID")
		}
		r.setTurnID(turnID)
		if !r.goal.cleaning && r.goal.unregister == nil && r.goal.input.Steering != nil && !r.normalizer.terminal {
			input := r.goal.input
			threadID := r.getThreadID()
			unregister, err := input.Steering.RegisterSteering(ctx, input.SessionID, input.RunID, func(steerCtx context.Context, additional agents.SteeringInput) error {
				if err := ctx.Err(); err != nil {
					return err
				}
				return r.steerInput(steerCtx, threadID, turnID, additional)
			})
			if err != nil {
				return err
			}
			r.goal.unregister = unregister
		}
	case "item/completed":
		if !r.normalizer.terminal && stringAt(message.Params, "item", "type") == "agentMessage" &&
			stringAt(message.Params, "item", "delivery") != "async" {
			r.goal.evidence = strings.TrimSpace(stringAt(message.Params, "item", "text"))
		}
	case "turn/completed":
		r.goal.finishedTurn = stringAt(message.Params, "turn", "id")
	}
	return nil
}

func (r *appServerRun) cleanupGoal(ctx context.Context, threadID string) error {
	clearErr := r.clearGoal(ctx, threadID)
	if clearErr != nil {
		_, pauseErr := r.goalRequest(ctx, "thread/goal/set", map[string]any{
			"threadId": threadID, "status": "paused", "origin": "automatic",
		}, true)
		if pauseErr != nil {
			clearErr = errors.Join(clearErr, pauseErr)
		}
	}
	_, turnID := r.ids()
	if turnID == "" || turnID == r.goal.finishedTurn {
		return clearErr
	}
	_, err := r.goalRequest(ctx, "turn/interrupt", map[string]any{"threadId": threadID, "turnId": turnID}, true)
	return errors.Join(clearErr, err)
}

func (r *appServerRun) clearGoal(ctx context.Context, threadID string) error {
	_, err := r.goalRequest(ctx, "thread/goal/clear", map[string]any{"threadId": threadID, "origin": "automatic"}, true)
	return err
}

func (r *appServerRun) resumeOrdinaryThread(ctx context.Context, workdir string) error {
	if err := r.pauseResumedGoal(ctx, r.providerSessionID); err != nil {
		return err
	}
	return r.resumeThread(ctx, r.providerSessionID, workdir)
}

func (r *appServerRun) pauseResumedGoal(ctx context.Context, threadID string) error {
	response, err := r.goalRequest(ctx, "thread/goal/get", map[string]any{"threadId": threadID}, true)
	if err != nil {
		return err
	}
	if response.Error != nil {
		if goalUnavailable(response.Error) || strings.HasPrefix(response.Error.Message, "thread not found:") {
			return nil
		}
		return goalRPCError("thread/goal/get", response.Error)
	}
	if stringAt(response.Result, "goal", "status") == "active" {
		_, err = r.goalRequest(ctx, "thread/goal/set", map[string]any{
			"threadId": threadID, "status": "paused", "origin": "automatic",
		}, true)
	}
	return err
}

func (r *appServerRun) goalRequest(ctx context.Context, method string, params map[string]any, quiet bool) (*rpcMessage, error) {
	id, err := r.rpc.sendRequest(method, params)
	if err != nil {
		return nil, err
	}
	if quiet {
		// Continue tracking turns during cleanup without emitting events on the canceled run.
		emit := r.emit
		r.emit = func(context.Context, agents.AgentEvent) error { return nil }
		defer func() { r.emit = emit }()
	}
	response, err := r.awaitResponse(ctx, id)
	if err != nil {
		return nil, err
	}
	if response.Error != nil && method != "thread/goal/get" {
		return nil, goalRPCError(method, response.Error)
	}
	return response, nil
}

func goalRPCError(method string, failure *rpcError) error {
	return fmt.Errorf("codex %s failed: %s", method, failure.Message)
}

func goalUnavailable(failure *rpcError) bool {
	message := strings.ToLower(failure.Message)
	return failure.Code == -32601 || message == "goals feature is disabled" ||
		(strings.Contains(message, "unknown variant") && strings.Contains(message, "thread/goal/get"))
}
