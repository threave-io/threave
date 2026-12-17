package httpapi

import (
	"context"
	"errors"
	"log"
	"mime"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/threave-io/threave/internal/channels"
	"github.com/threave-io/threave/internal/telegram"
)

func (api API) telegramRoutes(r chi.Router, adapter channels.Adapter) {
	path := "/api/sessions/{sessionId}/telegram"
	handler := func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		var req channelSettingsRequest
		if r.Method == http.MethodPost {
			if r.Header.Get("X-Threave-Telegram") != "settings" {
				writeError(w, 403, "Open session settings to manage Telegram.")
				return
			}
			if !decodeJSONBody(w, r, &req) {
				return
			}
		}
		writeChannelSettings(w, r, adapter, req)
	}
	r.Get(path, handler)
	r.Post(path, handler)
	sender, ok := adapter.(channels.RunSender)
	if !ok {
		return
	}
	r.Post(path+"/send", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		media, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
		if media != "application/json" {
			writeError(w, http.StatusUnsupportedMediaType, "Expected application/json")
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, telegram.MaxMessageBytes*6+1024)
		var req struct {
			Text string `json:"text"`
			Key  string `json:"key"`
			Run  string `json:"run_id"`
		}
		if !decodeJSONBody(w, r, &req) {
			return
		}
		if strings.TrimSpace(req.Text) == "" || len(req.Text) > telegram.MaxMessageBytes {
			writeError(w, 400, "Enter a Telegram message of up to 32 KiB.")
			return
		}
		if len(req.Key) > 200 || (req.Key != "" && strings.TrimSpace(req.Key) == "") || strings.ContainsRune(req.Key, 0) {
			writeError(w, 400, "Provide a nonblank Telegram delivery key of up to 200 bytes.")
			return
		}
		if err := sender.SendForRun(r.Context(), chi.URLParam(r, "sessionId"), req.Run, req.Text, req.Key); err != nil {
			code := http.StatusBadGateway
			switch {
			case errors.Is(err, telegram.ErrDeliveryPolicy), errors.Is(err, telegram.ErrRunMismatch):
				code = http.StatusForbidden
			case errors.Is(err, telegram.ErrNotConnected), errors.Is(err, telegram.ErrDeliveryKeyConflict):
				code = http.StatusConflict
			}
			writeError(w, code, err.Error())
			return
		}
		writeJSON(w, 200, map[string]bool{"sent": true})
	})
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
