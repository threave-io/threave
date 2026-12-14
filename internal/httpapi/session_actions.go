package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"hash/fnv"
	"log"
	"maps"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/threave-io/threave/internal/agents"
	eventservice "github.com/threave-io/threave/internal/events"
	runcontrol "github.com/threave-io/threave/internal/session"
	"github.com/threave-io/threave/internal/store"
)

func sessionCommand(content string, attachments, skills int) agents.AgentAction {
	if attachments == 0 && skills == 0 {
		switch strings.TrimSpace(content) {
		case "/clear":
			return agents.AgentActionClear
		case "/compact":
			return agents.AgentActionCompact
		}
	}
	return ""
}

// Hold the same lock from the session read (or queue claim) through run
// registration or clear commit so no start can use a stale provider session ID.
func (api API) lockSessionStart(sessionID string) func() {
	hash := fnv.New32a()
	_, _ = hash.Write([]byte(sessionID))
	lock := &api.sessionStarts[hash.Sum32()%uint32(len(api.sessionStarts))]
	lock.Lock()
	return lock.Unlock
}

func (api API) clearSessionHandler(w http.ResponseWriter, r *http.Request) {
	api.sessionActionHandler(w, r, agents.AgentActionClear)
}

func (api API) compactSessionHandler(w http.ResponseWriter, r *http.Request) {
	api.sessionActionHandler(w, r, agents.AgentActionCompact)
}

func (api API) sessionActionHandler(w http.ResponseWriter, r *http.Request, action agents.AgentAction) {
	if !validateEmptyBody(w, r, string(action)) {
		return
	}
	sessionID := chi.URLParam(r, "sessionId")
	defer api.lockSessionStart(sessionID)()
	session, err := api.store.GetSession(r.Context(), sessionID)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "session not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load session")
		return
	}
	api.writeSessionAction(w, r.Context(), session, action, nil)
}

func (api API) writeSessionAction(w http.ResponseWriter, ctx context.Context, session store.Session, action agents.AgentAction, source map[string]any) {
	response, status, message := api.executeSessionAction(ctx, session, action, source)
	if status != http.StatusAccepted {
		writeError(w, status, message)
		return
	}
	writeJSON(w, status, response)
}

func (api API) executeSessionAction(ctx context.Context, session store.Session, action agents.AgentAction, source map[string]any) (submitMessageResponse, int, string) {
	if session.ArchivedAt != nil {
		return submitMessageResponse{}, http.StatusConflict, "session is archived"
	}
	if session.Status == store.SessionStatusRunning || api.runs.Active(session.ID) {
		return submitMessageResponse{}, http.StatusConflict, "session is already running"
	}

	response := submitMessageResponse{SessionID: session.ID, AcceptedAs: "action", Action: action}
	if action == agents.AgentActionClear {
		if session.AgentType != "codex" && session.AgentType != "opencode" && session.AgentType != "claude" {
			return submitMessageResponse{}, http.StatusBadRequest, "session clear requires a codex, opencode, or claude session"
		}
		event, err := api.recordSessionAction(ctx, session.ID, action, source, "", "")
		if err != nil {
			log.Printf("failed to clear session context: session_id=%s error=%v", session.ID, err)
			return submitMessageResponse{}, http.StatusInternalServerError, "failed to clear session context"
		}
		if session.Status != store.SessionStatusIdle {
			session.Status = store.SessionStatusIdle
			session.UpdatedAt = event.CreatedAt
			session.CompletedAt = nil
			api.publishActionStatus(session, nil)
		}
		response.Status = string(store.SessionStatusIdle)
		return response, http.StatusAccepted, ""
	}

	if session.AgentType != "codex" && session.AgentType != "claude" {
		return submitMessageResponse{}, http.StatusBadRequest, "session action requires a codex or claude session"
	}
	if strings.TrimSpace(session.ProviderSessionID) == "" {
		message := "session has no codex thread to compact"
		if session.AgentType == "claude" {
			message = "session has no claude session to compact"
		}
		return submitMessageResponse{}, http.StatusConflict, message
	}
	metadata, _, err := submitOptionsMetadata(session.AgentType, session.AgentOptions, nil)
	if err != nil {
		return submitMessageResponse{}, http.StatusBadRequest, err.Error()
	}
	metadata["agent_action"] = string(action)
	for _, key := range []string{"run_trigger", "schedule_id", "occurrence_id", "scheduled_for", "telegram_delivery", "telegram_schedule_binding"} {
		if value, ok := source[key]; ok {
			metadata[key] = value
		}
	}
	agent, ok := api.agents.Get(session.AgentType)
	if !ok {
		return submitMessageResponse{}, http.StatusBadRequest, "unsupported agent_type"
	}
	if availability, ok := agent.(agents.Availability); ok && availability.Available() != nil {
		return submitMessageResponse{}, http.StatusServiceUnavailable, "agent unavailable"
	}
	runID, err := store.NewRunID()
	if err != nil {
		return submitMessageResponse{}, http.StatusInternalServerError, "failed to create run"
	}
	runCtx, cleanup, err := api.runs.RegisterRun(context.Background(), session.ID, runID)
	if errors.Is(err, runcontrol.ErrRunAlreadyActive) {
		return submitMessageResponse{}, http.StatusConflict, "session is already running"
	}
	if err != nil {
		return submitMessageResponse{}, http.StatusInternalServerError, "failed to register run"
	}
	event, err := api.recordSessionAction(ctx, session.ID, action, source, runID, "")
	if err != nil {
		cleanup()
		log.Printf("failed to persist compaction: session_id=%s error=%v", session.ID, err)
		return submitMessageResponse{}, http.StatusInternalServerError, "failed to persist session action"
	}
	session.Status = store.SessionStatusRunning
	session.UpdatedAt = event.CreatedAt
	session.CompletedAt = nil
	api.publishActionStatus(session, map[string]any{
		"run_id": runID, "run_kind": string(action), "agent_type": session.AgentType,
		"workspace_path": sessionWorkspacePath(session, api.workdir), "agent_options": metadata,
	})
	go func() {
		completed := api.runAgent(runCtx, session, "", nil, nil, agent, metadata, action, runID)
		if occurrenceID, _ := source["occurrence_id"].(string); occurrenceID != "" {
			status := api.scheduleRunStatus(session.ID, completed)
			api.schedules.MarkFinished(context.Background(), session.ID, source["schedule_id"].(string), occurrenceID, status)
		}
		cleanup()
		api.startQueuedMessageRun(context.Background(), session.ID)
	}()
	response.RunID = runID
	response.Status = string(session.Status)
	return response, http.StatusAccepted, ""
}

func (api API) publishActionStatus(session store.Session, metadata map[string]any) {
	if err := api.appendSessionStatusUpdated(context.Background(), session, metadata); err != nil {
		log.Printf("failed to emit action session status: session_id=%s error=%v", session.ID, err)
	}
}

func (api API) recordSessionAction(ctx context.Context, sessionID string, action agents.AgentAction, source map[string]any, runID, failure string) (store.Event, error) {
	payload := map[string]any{"action": string(action), "text": userActionText(action)}
	maps.Copy(payload, source)
	if payload["client_submission_id"] == "" {
		delete(payload, "client_submission_id")
	}
	if runID != "" {
		payload["run_id"] = runID
		payload["status"] = string(store.SessionStatusRunning)
	} else if failure == "" {
		payload["status"] = string(store.SessionStatusIdle)
	}
	eventType, eventStatus := "session.action.completed", store.EventStatusCompleted
	occurrenceStatus := "completed"
	if failure != "" {
		payload["error"] = failure
		eventType, eventStatus = "session.action.failed", store.EventStatusFailed
		occurrenceStatus = "failed"
	} else if runID != "" {
		occurrenceStatus = "running"
	}
	encoded, err := json.Marshal(payload)
	if err != nil {
		return store.Event{}, err
	}
	queueItemID, _ := source["queue_item_id"].(string)
	occurrenceID, _ := source["occurrence_id"].(string)
	event, err := api.events.Append(ctx, eventservice.AppendParams{
		SessionID: sessionID, Type: eventType, Role: "system", Status: eventStatus, Payload: encoded,
		SessionAction: &store.SessionActionMutation{
			Clear: action == agents.AgentActionClear && failure == "",
			RunID: runID, QueueItemID: queueItemID, OccurrenceID: occurrenceID, Error: failure,
		},
	})
	if err == nil && occurrenceID != "" {
		api.schedules.PublishOccurrenceStatus(context.Background(), sessionID, source["schedule_id"].(string), occurrenceID, occurrenceStatus)
	}
	return event, err
}

func queueScheduleMetadata(occurrence *store.ScheduleOccurrence) map[string]any {
	if occurrence == nil {
		return map[string]any{}
	}
	return map[string]any{
		"run_trigger": "schedule", "schedule_id": occurrence.ScheduleID,
		"occurrence_id": occurrence.ID, "scheduled_for": occurrence.ScheduledFor.UTC().Format(time.RFC3339Nano),
		"telegram_delivery": occurrence.TelegramDelivery, "telegram_schedule_binding": occurrence.TelegramScheduleBinding,
	}
}

func (api API) scheduleRunStatus(sessionID string, completed bool) string {
	if completed {
		return "completed"
	}
	if session, err := api.store.GetSession(context.Background(), sessionID); err == nil && session.Status == store.SessionStatusIdle {
		return "cancelled"
	}
	return "failed"
}
