package httpapi

import (
	"context"
	"errors"
	"mime"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/threave-io/threave/internal/channels"
	"github.com/threave-io/threave/internal/store"
	"github.com/threave-io/threave/internal/telegram"
)

const twilioChannelKind = "twilio"

func (api API) channelRoutes(r chi.Router, registry *channels.Registry) {
	registry.SetDispatch(api.dispatchChannelMessage)
	const path = "/api/sessions/{sessionId}/channels"
	r.Get(path, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if !api.sessionExists(w, r, chi.URLParam(r, "sessionId")) {
			return
		}
		writeJSON(w, http.StatusOK, map[string][]string{"providers": registry.Kinds()})
	})
	handler := func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		adapter, ok := registry.Get(chi.URLParam(r, "kind"))
		if !ok {
			writeError(w, http.StatusNotFound, "channel provider not found")
			return
		}
		var req channelSettingsRequest
		if r.Method == http.MethodPost {
			if r.Header.Get("X-Threave-Channel") != "settings" {
				writeError(w, http.StatusForbidden, "Open session settings to manage channels.")
				return
			}
			media, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
			if media != "application/json" {
				writeError(w, http.StatusUnsupportedMediaType, "Expected application/json")
				return
			}
			r.Body = http.MaxBytesReader(w, r.Body, 4096)
			if !decodeJSONBody(w, r, &req) {
				return
			}
			if strings.TrimSpace(req.Action) == "" {
				writeError(w, http.StatusBadRequest, "Channel action is required.")
				return
			}
		}
		if !api.sessionExists(w, r, chi.URLParam(r, "sessionId")) {
			return
		}
		writeChannelSettings(w, r, adapter, req)
	}
	r.Get(path+"/{kind}", handler)
	r.Post(path+"/{kind}", handler)
	if adapter, ok := registry.Get(telegram.Kind); ok {
		api.telegramRoutes(r, adapter)
	}
}

type channelSettingsRequest struct {
	Action string `json:"action"`
	Name   string `json:"name"`
}

func writeChannelSettings(w http.ResponseWriter, r *http.Request, adapter channels.Adapter, req channelSettingsRequest) {
	status, err := adapter.ManageChannel(r.Context(), chi.URLParam(r, "sessionId"), req.Action, req.Name)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, status)
}

type twilioQueueStore interface {
	ClaimTwilioQueuedMessage(ctx context.Context, sessionID, queueID string) (store.QueuedMessage, error)
}

func (api API) dispatchChannelMessage(queued store.QueuedMessage) error {
	ctx := context.Background()
	if queued.SourceKind == twilioChannelKind {
		db, ok := api.store.(twilioQueueStore)
		if !ok {
			return errors.New("Twilio queue dispatch unavailable")
		}
		// The worker can revisit this queue entry. Claim only the validated item
		// and leave queue activity to the durable queue and run events.
		defer api.lockSessionStart(queued.SessionID)()
		var claimed bool
		started, _ := api.dispatchQueuedMessage(ctx, queued.SessionID, func(ctx context.Context, sessionID string) (store.QueuedMessage, error) {
			q, err := db.ClaimTwilioQueuedMessage(ctx, sessionID, queued.ID)
			claimed = err == nil
			return q, err
		})
		if claimed && !started {
			return errors.New("claimed Twilio prompt could not start a run")
		}
		return nil
	}
	err := api.appendQueuedMessageQueued(ctx, queued)
	go api.startQueuedMessageRun(ctx, queued.SessionID)
	return err
}
