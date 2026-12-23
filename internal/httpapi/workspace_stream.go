package httpapi

import (
	"net/http"
	"time"
)

func (api API) sessionFilesStreamHandler(w http.ResponseWriter, r *http.Request) {
	_, root, ok := api.sessionWorkspace(w, r)
	if !ok {
		return
	}
	if _, ok := w.(http.Flusher); !ok {
		writeError(w, http.StatusInternalServerError, "streaming is not supported")
		return
	}

	ctx := r.Context()
	ready, changed, release := api.workspaceWatches.Subscribe(root)
	defer release()
	select {
	case <-ready:
	case <-ctx.Done():
		return
	}

	headers := w.Header()
	headers.Set("Content-Type", "text/event-stream")
	headers.Set("Cache-Control", "no-cache")
	headers.Set("X-Accel-Buffering", "no")
	controller := http.NewResponseController(w)
	if err := writeSSEControl(w, "ready", struct{}{}); err != nil || controller.Flush() != nil {
		return
	}

	heartbeat := time.NewTicker(15 * time.Second)
	defer heartbeat.Stop()
	for {
		var err error
		select {
		case <-ctx.Done():
			return
		case <-changed:
			err = writeSSEControl(w, "changed", struct{}{})
		case <-heartbeat.C:
			err = writeSSEComment(w, "keep-alive")
		}
		if err != nil || controller.Flush() != nil {
			return
		}
	}
}
