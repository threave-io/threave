package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/threave-io/threave/internal/agents"
	eventservice "github.com/threave-io/threave/internal/events"
	runcontrol "github.com/threave-io/threave/internal/session"
	"github.com/threave-io/threave/internal/store"
)

type goalRequest struct {
	Revision  *int64 `json:"revision"`
	Objective string `json:"objective"`
}

func (api API) appendGoal(ctx context.Context, id, kind string, revision int64, fields map[string]any) (int64, error) {
	if fields == nil {
		fields = map[string]any{}
	}
	fields["revision"] = revision
	payload, err := json.Marshal(fields)
	if err != nil {
		return 0, err
	}
	e, err := api.events.Append(ctx, eventservice.AppendParams{SessionID: id, Type: kind, Role: "system", Status: store.EventStatusCompleted, Payload: payload})
	return e.Seq, err
}

func (api API) goalHandler(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "sessionId")
	ctx := r.Context()
	if r.Method != http.MethodGet {
		defer api.lockSessionStart(id)()
	}
	session, err := api.store.GetSession(ctx, id)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, 404, "session not found")
		return
	}
	if err != nil {
		writeError(w, 500, "failed to load session")
		return
	}
	if r.Method == http.MethodGet {
		api.writeGoal(w, ctx, id)
		return
	}
	if session.ArchivedAt != nil {
		writeError(w, 409, "session is archived")
		return
	}
	var request goalRequest
	if r.Method == http.MethodDelete {
		rev, err := strconv.ParseInt(r.URL.Query().Get("revision"), 10, 64)
		if err != nil {
			writeError(w, 400, "goal revision is required")
			return
		}
		request.Revision = &rev
	} else if !decodeJSONBody(w, r, &request) {
		return
	}
	if request.Revision == nil || *request.Revision < 0 {
		writeError(w, 400, "goal revision is required")
		return
	}
	goal, err := api.store.GetGoal(ctx, id)
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		writeError(w, 500, "failed to read goal")
		return
	}
	if *request.Revision != goal.Revision {
		writeError(w, 409, "goal changed, refresh and try again")
		return
	}
	if goal.Revision == 0 && r.Method != http.MethodPut {
		writeError(w, 404, "no goal set")
		return
	}
	fields := map[string]any{}
	var kind string
	switch r.Method {
	case http.MethodPut:
		objective := strings.TrimSpace(request.Objective)
		if objective == "" || len(objective) > 32768 {
			writeError(w, 400, "enter a goal of up to 32 KiB")
			return
		}
		fields["objective"] = objective
		kind = store.EventTypeGoalUpdated
		if goal.Revision == 0 {
			kind = store.EventTypeGoalCreated
		}
	case http.MethodDelete:
		kind = store.EventTypeGoalCleared
	case http.MethodPost:
		switch op := chi.URLParam(r, "operation"); op {
		case "start", "resume":
			if api.startGoal(w, r, session, goal, op) {
				api.writeGoal(w, ctx, id)
			}
			return
		case "pause":
			kind = store.EventTypeGoalPaused
		default:
			writeError(w, 404, "unknown goal operation")
			return
		}
	}
	// Only interrupt the exact run that owns the revision being replaced.
	var owner struct {
		RunID string `json:"run_id"`
	}
	if goal.Status == store.GoalStatusActive {
		e, err := api.store.GetEvent(ctx, id, goal.Revision)
		if err != nil || json.Unmarshal(e.Payload, &owner) != nil || owner.RunID == "" {
			writeError(w, 500, "failed to identify goal run")
			return
		}
	}
	if _, err := api.appendGoal(ctx, id, kind, goal.Revision, fields); err != nil {
		if errors.Is(err, store.ErrGoalConflict) {
			writeError(w, 409, "goal changed or action unavailable")
		} else {
			writeError(w, 500, "failed to update goal")
		}
		return
	}
	if owner.RunID != "" {
		err := api.runs.CancelRun(id, owner.RunID, runcontrol.Cancellation{Source: "user", Reason: "goal changed"})
		if err != nil && !errors.Is(err, runcontrol.ErrRunNotActive) && !errors.Is(err, runcontrol.ErrRunAlreadyCanceled) {
			writeError(w, 500, "goal changed but the run could not be stopped")
			return
		}
	}
	api.writeGoal(w, ctx, id)
}

func (api API) writeGoal(w http.ResponseWriter, ctx context.Context, id string) {
	goal, err := api.store.GetGoal(ctx, id)
	if errors.Is(err, store.ErrNotFound) {
		writeJSON(w, 200, map[string]any{"goal": nil})
		return
	}
	if err != nil {
		writeError(w, 500, "failed to load goal")
		return
	}
	writeJSON(w, 200, map[string]any{"goal": goal})
}

func (api API) startGoal(w http.ResponseWriter, r *http.Request, session store.Session, goal store.Goal, op string) bool {
	if session.Status == store.SessionStatusRunning || api.runs.Active(session.ID) || session.PendingInputCount > 0 || session.PendingPermissionCount > 0 {
		writeError(w, 409, "finish the current run and resolve pending requests first")
		return false
	}
	kind := store.EventTypeGoalStarted
	if op == "resume" {
		kind = store.EventTypeGoalResumed
	}
	if (op == "start" && goal.Status != "saved" && goal.Status != "completed") || (op == "resume" && goal.Status != "paused" && goal.Status != "blocked") {
		writeError(w, 409, "goal cannot "+op+" from its current state")
		return false
	}
	agent, ok := api.agents.Get(session.AgentType)
	if !ok {
		writeError(w, 400, "unsupported agent_type")
		return false
	}
	if !api.agentAvailable(w, agent) {
		return false
	}
	metadata, options, err := submitOptionsMetadata(session.AgentType, session.AgentOptions, nil)
	if err != nil {
		writeError(w, 400, err.Error())
		return false
	}
	runID, err := store.NewRunID()
	if err != nil {
		writeError(w, 500, "failed to create goal run")
		return false
	}
	var revision int64
	_, _, ok = api.startSessionRunWithID(w, r, session, goal.Objective, nil, nil, agent, metadata, options, agents.AgentActionMessage, func(ctx context.Context) error {
		seq, err := api.appendGoal(ctx, session.ID, kind, goal.Revision, map[string]any{"run_id": runID})
		if err != nil {
			return err
		}
		revision = seq
		metadata["goal_revision"] = seq
		source := map[string]any{"goal_revision": seq}
		if r.Header.Get("X-Threave-Client") == "web" {
			api.markWebTurn(ctx, session.ID, "", runID, source)
		}
		return api.appendUserMessage(ctx, session.ID, goal.Objective, nil, nil, options, source, "")
	}, "failed to start goal", runID)
	if !ok && revision != 0 {
		if _, err := api.appendGoal(context.Background(), session.ID, store.EventTypeGoalBlocked, revision, map[string]any{"blocked_reason": "Could not start the goal run."}); err != nil {
			log.Printf("block unstarted goal %s: %v", session.ID, err)
		}
	}
	return ok
}
