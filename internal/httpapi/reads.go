package httpapi

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/threave-io/threave/internal/store"
)

type sessionReadStore interface {
	MarkSessionsRead(context.Context, string, *int64) (map[string]int64, error)
	SessionReadPositions(context.Context) (map[string]int64, error)
}

func (api API) sessionReadsHandler(w http.ResponseWriter, r *http.Request) {
	db, ok := api.store.(sessionReadStore)
	if !ok {
		writeError(w, http.StatusNotImplemented, "session reads unavailable")
		return
	}
	var reads map[string]int64
	var err error
	if r.Method == http.MethodGet {
		reads, err = db.SessionReadPositions(r.Context())
	} else {
		var req struct {
			SessionID string `json:"session_id"`
			All       bool   `json:"all"`
			Seq       *int64 `json:"seq"`
		}
		if !decodeJSONBody(w, r, &req) {
			return
		}
		req.SessionID = strings.TrimSpace(req.SessionID)
		if (req.SessionID != "") == req.All || (req.Seq != nil && (req.All || *req.Seq <= 0)) {
			writeError(w, http.StatusBadRequest, "choose one session or all sessions")
			return
		}
		reads, err = db.MarkSessionsRead(r.Context(), req.SessionID, req.Seq)
	}
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "session not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to access session reads")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"reads": reads})
}
