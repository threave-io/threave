package httpapi

import (
	"context"
	"log"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/threave-io/threave/internal/store"
	"github.com/threave-io/threave/internal/telegram"
)

func (api API) telegramRoutes(r chi.Router, t *telegram.Service) {
	t.Dispatch = func(q store.QueuedMessage) error {
		ctx := context.Background()
		err := api.appendQueuedMessageQueued(ctx, q)
		go api.startQueuedMessageRun(ctx, q.SessionID)
		return err
	}
	path := "/api/sessions/{sessionId}/telegram"
	handler := func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if t == nil {
			writeError(w, 503, "Telegram unavailable")
			return
		}
		var req struct{ Action, Name string }
		if r.Method == http.MethodPost {
			if r.Header.Get("X-Threave-Telegram") != "settings" {
				writeError(w, 403, "Open session settings to manage Telegram.")
				return
			}
			if !decodeJSONBody(w, r, &req) {
				return
			}
		}
		st, err := t.Manage(r.Context(), chi.URLParam(r, "sessionId"), req.Action, req.Name)
		if err != nil {
			writeError(w, 400, err.Error())
			return
		}
		writeJSON(w, 200, st)
	}
	r.Get(path, handler)
	r.Post(path, handler)
}

func (api API) markWebTurn(ctx context.Context, session, queue, run string, source map[string]any) {
	db, ok := api.store.(interface {
		TelegramWebTarget(context.Context, string, string) (string, string, error)
	})
	if !ok {
		return
	}
	id, mode, err := db.TelegramWebTarget(ctx, session, queue)
	if err != nil {
		log.Printf("Telegram delivery settings unavailable for session %s", session)
		return
	}
	if id != "" {
		source["telegram_web_binding"] = id
		source["telegram_web_mode"] = mode
		source["run_id"] = run
	}
}
