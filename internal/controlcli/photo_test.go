package controlcli

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestImageCommands(t *testing.T) {
	var img bytes.Buffer
	if err := png.Encode(&img, image.NewRGBA(image.Rect(0, 0, 2, 2))); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "photo.png")
	if err := os.WriteFile(path, img.Bytes(), 0600); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		args           []string
		route, receipt string
	}{
		{[]string{"telegram", "send", "--image", path}, "telegram/send", `{"sent":true}`},
		{[]string{"sms", "attach", path}, "channels/twilio/attachment", `{"attached":true}`},
	} {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			var req struct {
				Image []byte
				Run   string `json:"run_id"`
			}
			if r.Method != "POST" || r.URL.Path != "/api/sessions/session/"+tc.route || json.NewDecoder(r.Body).Decode(&req) != nil || req.Run != "run" || !bytes.Equal(req.Image, img.Bytes()) {
				t.Error("wrong image request")
			}
			io.WriteString(w, tc.receipt)
		}))
		defer server.Close()
		cli := CLI{Stdout: io.Discard, Getenv: func(k string) string {
			return map[string]string{"THREAVE_SESSION_ID": "session", "THREAVE_RUN_ID": "run", "THREAVE_API_URL": server.URL}[k]
		}}
		if err := cli.Run(context.Background(), tc.args); err != nil {
			t.Fatal(err)
		}
	}
}
