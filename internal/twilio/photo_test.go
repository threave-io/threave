package twilio

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/png"
	"io"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/threave-io/threave/internal/store"
)

func TestMMSReply(t *testing.T) {
	var photo bytes.Buffer
	if err := png.Encode(&photo, image.NewRGBA(image.Rect(0, 0, 4, 4))); err != nil {
		t.Fatal(err)
	}
	f := newServiceFixture(t)
	var uploads, sends atomic.Int32
	media := "ME" + strings.Repeat("1", 32)
	client := providerFixtureREST(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/Services/" + fixtureService + "/Media":
			uploads.Add(1)
			data, err := io.ReadAll(r.Body)
			if err != nil || !bytes.Equal(data, photo.Bytes()) || r.Header.Get("Content-Type") != "image/png" || r.Method != "POST" {
				t.Error("incorrect MCS upload")
			}
			w.WriteHeader(201)
			fmt.Fprintf(w, `{"account_sid":%q,"service_sid":%q,"sid":%q}`, fixtureAccount, fixtureService, media)
		case fixtureConversationPath + "/Participants":
			io.WriteString(w, fixtureParticipantPage)
		case fixtureConversationPath + "/Messages":
			if r.PostFormValue("MediaSid") != media || r.PostFormValue("Author") != outboundAuthor || r.PostForm.Has("Body") {
				t.Error("wrong MMS fields")
			}
			sends.Add(1)
			w.WriteHeader(201)
			io.WriteString(w, fixtureMessageReceipt)
		default:
			t.Errorf("unexpected request %s", r.URL.Path)
			w.WriteHeader(404)
		}
	})
	client.mediaOrigin = client.origin
	previous := twilioConversations
	twilioConversations = client
	defer func() { twilioConversations = previous }()
	f.manage("connect")
	for i, id := range []string{"a", "b", "c"} {
		f.expectReceive(fixtureConversation, id)
		f.step()
		q := f.queued[i]
		if err := f.db.AttachSMSPhoto(f.ctx, f.parent.ID, q.ID, photo.Bytes()); !errors.Is(err, store.ErrNotFound) {
			t.Fatal("cross-session attachment", err)
		}
		if i == 0 {
			payload, _ := json.Marshal(map[string]any{"run_id": q.ID, "item_type": "imageGeneration", "result": map[string]any{"content": []any{map[string]any{"type": "image", "mimeType": "image/png", "data": photo.Bytes()}}}})
			if _, err := f.db.AppendEvent(f.ctx, store.AppendEventParams{SessionID: q.SessionID, Type: "tool.call.completed", Role: "assistant", Status: store.EventStatusCompleted, Payload: payload}); err != nil {
				t.Fatal(err)
			}
		} else if err := f.db.AttachSMSPhoto(f.ctx, q.SessionID, q.ID, photo.Bytes()); err != nil {
			t.Fatal(err)
		}
		text := ""
		if i == 0 {
			text = "Here it is."
		}
		f.finish(q, text, i != 2)
		f.step()
		f.step()
	}
	if uploads.Load() != 2 || sends.Load() != 2 || len(f.sent) != 1 || f.sent[0] != "Here it is." {
		t.Fatalf("uploads=%d sends=%d texts=%v", uploads.Load(), sends.Load(), f.sent)
	}
}
