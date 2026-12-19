package controlcli

import (
	"context"
	"io"
	"net/http"
	"net/url"
	"os"

	"github.com/threave-io/threave/internal/channels"
)

func readChannelPhoto(path string) ([]byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, channels.MaxPhotoBytes+1))
	if err != nil {
		return nil, err
	}
	if err := channels.ValidatePhoto(data); err != nil {
		return nil, usageError("%v", err)
	}
	return data, nil
}

func (c CLI) sms(ctx context.Context, args []string) error {
	session, run := c.Getenv("THREAVE_SESSION_ID"), c.Getenv("THREAVE_RUN_ID")
	if len(args) == 3 && args[2] == "--json" {
		args = args[:2]
	}
	if len(args) != 2 || args[0] != "attach" || session == "" || run == "" {
		return usageError("use threave sms attach <image-path> inside an active SMS run")
	}
	photo, err := readChannelPhoto(args[1])
	if err != nil {
		return err
	}
	return c.requestJSON(ctx, http.MethodPost, c.server()+"/api/sessions/"+url.PathEscape(session)+"/channels/twilio/attachment", map[string]any{"run_id": run, "image": photo})
}
