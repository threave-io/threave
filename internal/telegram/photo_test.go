package telegram

import (
	"bytes"
	"encoding/json"
	"errors"
	"image"
	"image/png"
	"io"
	"net/http"
	"sync/atomic"
	"testing"
	"time"

	"github.com/threave-io/threave/internal/store"
)

func TestExplicitTelegramPhoto(t *testing.T) {
	ctx, db, b, _ := outboxFixture(t)
	var photo bytes.Buffer
	if err := png.Encode(&photo, image.NewRGBA(image.Rect(0, 0, 4, 4))); err != nil {
		t.Fatal(err)
	}
	var sends atomic.Int32
	w := outboxWorker(t, ctx, db, b, func(res http.ResponseWriter, r *http.Request) {
		sends.Add(1)
		f, _, err := r.FormFile("photo")
		if err != nil {
			t.Error(err)
			res.WriteHeader(400)
			return
		}
		defer f.Close()
		data, _ := io.ReadAll(f)
		if r.URL.Path != "/botPRIVATE/sendPhoto" || r.FormValue("chat_id") != "9" || r.FormValue("disable_notification") != "false" || !bytes.Equal(data, photo.Bytes()) {
			t.Error("incorrect Telegram upload")
		}
		io.WriteString(res, `{"ok":true,"result":{"message_id":7}}`)
	})
	runTestOutbox(t, ctx, w)
	for range 2 {
		if err := w.SendPhotoForRun(ctx, b.SessionID, "", "", "photo-1", photo.Bytes()); err != nil {
			t.Fatal(err)
		}
	}
	if err := w.SendPhotoForRun(ctx, b.SessionID, "", "different", "photo-1", photo.Bytes()); !errors.Is(err, ErrDeliveryKeyConflict) {
		t.Fatal(err)
	}
	if err := w.SendPhotoForRun(ctx, b.SessionID, "wrong", "", "photo-2", photo.Bytes()); !errors.Is(err, ErrRunMismatch) {
		t.Fatal(err)
	}
	if sends.Load() != 1 {
		t.Fatal(sends.Load())
	}
}

func TestGeneratedPhotoOnlyForMatchingCompletedTurn(t *testing.T) {
	ctx, db, b, _ := outboxFixture(t)
	w := outboxWorker(t, ctx, db, b, nil)
	var photo bytes.Buffer
	if err := png.Encode(&photo, image.NewRGBA(image.Rect(0, 0, 4, 4))); err != nil {
		t.Fatal(err)
	}
	appendImage := func(run, kind, parent string, data []byte) {
		payload, _ := json.Marshal(fields{"run_id": run, "item_type": kind, "parent_tool_use_id": parent, "result": fields{"content": []fields{{"type": "image", "mimeType": "image/png", "data": data}}}})
		if _, err := db.AppendEvent(ctx, store.AppendEventParams{SessionID: b.SessionID, Type: "tool.call.completed", Role: "assistant", Status: store.EventStatusCompleted, Payload: payload}); err != nil {
			t.Fatal(err)
		}
	}
	appendImage("good", "imageGeneration", "", photo.Bytes())
	appendImage("other", "imageGeneration", "", []byte("unrelated"))
	appendImage("good", "mcpToolCall", "", []byte("screenshot"))
	appendImage("good", "imageGeneration", "child", []byte("child"))
	d := display{worker: w, run: "good"}
	terminal := store.Event{Seq: 5, Type: "agent.run.completed", Status: store.EventStatusCompleted, Payload: json.RawMessage(`{"run_id":"good"}`)}
	if err := d.apply(ctx, terminal); err != nil {
		t.Fatal(err)
	}
	item, _, err := db.ClaimTelegramDelivery(ctx, b.ID, time.Now())
	if err != nil || !bytes.Equal(item.Photo, photo.Bytes()) {
		t.Fatalf("wrong generated image, %d bytes, %v", len(item.Photo), err)
	}
}
