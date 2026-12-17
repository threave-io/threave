package httpapi

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"
	eventservice "github.com/threave-io/threave/internal/events"
	"github.com/threave-io/threave/internal/store"
)

type instructionsResponse struct {
	Instructions []store.InstructionPin `json:"instructions"`
}

func (api API) instructionsHandler(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	id := chi.URLParam(r, "sessionId")
	session, err := api.store.GetSession(ctx, id)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "session not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load session")
		return
	}
	if r.Method == http.MethodPut || r.Method == http.MethodDelete {
		if session.ArchivedAt != nil {
			writeError(w, http.StatusConflict, "cannot change instructions in an archived session")
			return
		}
		seq, err := strconv.ParseInt(chi.URLParam(r, "seq"), 10, 64)
		if err != nil || seq <= 0 {
			writeError(w, http.StatusBadRequest, "expected a positive message sequence")
			return
		}
		eventType := store.EventTypeInstructionPinned
		if r.Method == http.MethodDelete {
			eventType = store.EventTypeInstructionUnpinned
		}
		// Resolve the message from the session's own history inside the append transaction.
		payload, _ := json.Marshal(map[string]int64{"message_seq": seq})
		_, err = api.events.Append(ctx, eventservice.AppendParams{
			SessionID: id, Type: eventType, Role: "system", Status: store.EventStatusCompleted, Payload: payload,
		})
		switch {
		case err == nil, errors.Is(err, store.ErrInstructionPinUnchanged):
		case errors.Is(err, store.ErrNotFound):
			writeError(w, http.StatusNotFound, "message not found")
			return
		case errors.Is(err, store.ErrInvalidArgument):
			writeError(w, http.StatusBadRequest, "only saved user messages with text can be pinned")
			return
		default:
			writeError(w, http.StatusInternalServerError, "failed to update pinned instructions")
			return
		}
	}
	pins, err := api.store.ListInstructionPins(ctx, id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load pinned instructions")
		return
	}
	writeJSON(w, http.StatusOK, instructionsResponse{Instructions: pins})
}
