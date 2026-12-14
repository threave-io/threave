package telegram

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/threave-io/threave/internal/store"
)

func outboxFixture(t *testing.T) (context.Context, *store.Store, store.TelegramBinding, string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	t.Cleanup(cancel)
	path := filepath.Join(t.TempDir(), "outbox.db")
	db, err := store.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	sess, err := db.CreateSession(ctx, store.CreateSessionParams{Title: "Outbox", AgentType: "fake"})
	if err != nil {
		t.Fatal(err)
	}
	b := store.TelegramBinding{ID: "binding", SessionID: sess.ID, BotID: 1, Config: json.RawMessage(`{"state":"connected"}`)}
	if err := db.CreateTelegramBinding(ctx, b); err != nil {
		t.Fatal(err)
	}
	return ctx, db, b, path
}

func outboxWorker(t *testing.T, ctx context.Context, db *store.Store, b store.TelegramBinding, handler http.HandlerFunc) *worker {
	t.Helper()
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	s := New(ctx, db, nil, nil)
	w := &worker{
		Service: s, binding: b, status: Status{State: "connected", Sender: 9},
		bot: bot{server.URL + "/botPRIVATE/"}, outbound: make(chan outboundMessage), done: make(chan struct{}),
	}
	s.workers[b.ID] = w
	return w
}

func runTestOutbox(t *testing.T, ctx context.Context, w *worker) {
	t.Helper()
	child, cancel := context.WithCancel(ctx)
	done := make(chan error, 1)
	go func() {
		explicit := make(chan error, 1)
		go func() { explicit <- w.sendExplicit(child) }()
		err := w.deliverOutbox(child)
		cancel()
		<-explicit
		close(w.done)
		done <- err
	}()
	t.Cleanup(func() {
		cancel()
		if err := <-done; err != nil && !errors.Is(err, context.Canceled) {
			t.Errorf("outbox stopped unexpectedly: %v", err)
		}
	})
}

func replyWithReceipt(w http.ResponseWriter) {
	_, _ = w.Write([]byte(`{"ok":true,"result":{"message_id":42}}`))
}

func TestOutboxOrderedChunksAndSafeFloodRetry(t *testing.T) {
	ctx, db, b, _ := outboxFixture(t)
	type request struct {
		text string
		when time.Time
	}
	requests := make(chan request, 8)
	var tries atomic.Int32
	w := outboxWorker(t, ctx, db, b, func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Text string `json:"text"`
			Chat int    `json:"chat_id"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Chat != 9 || !utf8.ValidString(body.Text) {
			t.Errorf("invalid bot request: %+v, %v", body, err)
		}
		requests <- request{body.Text, time.Now()}
		if tries.Add(1) == 1 {
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = w.Write([]byte(`{"ok":false,"error_code":429,"parameters":{"retry_after":2}}`))
			return
		}
		replyWithReceipt(w)
	})
	first, second := strings.Repeat("a", 3799), "🐦 rest"
	id, err := w.enqueueDelivery(ctx, "event-1", first+second)
	if err != nil {
		t.Fatal(err)
	}
	last, err := w.enqueueDelivery(ctx, "event-2", "next")
	if err != nil {
		t.Fatal(err)
	}
	runTestOutbox(t, ctx, w)

	var previous time.Time
	for i, want := range []string{first, first, second, "next"} {
		select {
		case got := <-requests:
			if got.text != want {
				t.Fatalf("request %d has %d bytes, want %d", i, len(got.text), len(want))
			}
			if i == 1 && got.when.Sub(previous) < 1950*time.Millisecond {
				t.Fatal("send retried before Telegram's flood wait elapsed")
			}
			previous = got.when
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		}
	}
	for _, delivery := range []int64{id, last} {
		if err := w.Service.waitForDelivery(ctx, w, delivery); err != nil {
			t.Fatal(err)
		}
	}
	var st Status
	if err := w.Service.deliveryStatus(ctx, b.ID, &st); err != nil || st.Pending != 0 || st.Failed != 0 || st.Uncertain != 0 || st.LastDelivered == 0 {
		t.Fatalf("delivery status %+v, %v", st, err)
	}
}

func TestOutboxCrashRecoveryAndLegacyReservations(t *testing.T) {
	ctx, db, b, path := outboxFixture(t)
	w := &worker{Service: New(ctx, db, nil, nil), binding: b}
	first, err := w.enqueueDelivery(ctx, "explicit-key-once", strings.Repeat("a", 3801))
	if err != nil {
		t.Fatal(err)
	}
	attempt, _, err := db.ClaimTelegramDelivery(ctx, b.ID, time.Now())
	if err != nil || attempt.ID != first {
		t.Fatalf("claim %+v, %v", attempt, err)
	}
	if _, err := db.ReserveTelegramSend(ctx, b.ID, "event-1-0"); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ReserveTelegramSend(ctx, b.ID, "event-2-0"); err != nil {
		t.Fatal(err)
	}
	if err := db.ConfirmTelegramSend(ctx, b.ID, "event-2-0", 1); err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"event-1", "event-2"} {
		if err := w.enqueue(ctx, key, "legacy"); err != nil {
			t.Fatal(err)
		}
	}
	if err := w.enqueue(ctx, "event-3", "queued"); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	db, err = store.Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })

	sends := make(chan string, 8)
	w = outboxWorker(t, ctx, db, b, func(w http.ResponseWriter, r *http.Request) {
		var body fields
		_ = json.NewDecoder(r.Body).Decode(&body)
		text := body["text"].(string)
		sends <- text
		switch text {
		case "rejected":
			w.WriteHeader(http.StatusForbidden)
		case "ambiguous":
			w.WriteHeader(http.StatusInternalServerError)
		default:
			replyWithReceipt(w)
		}
	})
	runTestOutbox(t, ctx, w)
	if err := w.Service.SendKey(ctx, b.SessionID, strings.Repeat("a", 3801), "once"); !errors.Is(err, errDeliveryUncertain) {
		t.Fatalf("crashed attempt: %v", err)
	}
	if err := w.Service.SendKey(ctx, b.SessionID, "changed", "once"); !errors.Is(err, ErrDeliveryKeyConflict) {
		t.Fatalf("conflicting key: %v", err)
	}
	if err := w.Service.SendKey(ctx, b.SessionID, "rejected", "rejection"); !errors.Is(err, errDeliveryFailed) {
		t.Fatalf("definitive rejection: %v", err)
	}
	for i := 0; i < 2; i++ {
		if err := w.Service.SendKey(ctx, b.SessionID, "ambiguous", "ambiguity"); !errors.Is(err, errDeliveryUncertain) {
			t.Fatalf("uncertain attempt: %v", err)
		}
		if err := w.Service.SendKey(ctx, b.SessionID, "confirmed", "stable"); err != nil {
			t.Fatal(err)
		}
	}
	for _, want := range []string{"queued", "rejected", "ambiguous", "confirmed"} {
		select {
		case got := <-sends:
			if got != want {
				t.Fatalf("sent %q, wanted %q", got, want)
			}
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		}
	}
	if len(sends) != 0 {
		t.Fatal("duplicate network attempt")
	}
	st, err := w.Service.Manage(ctx, b.SessionID, "", "")
	if err != nil || st.Pending != 0 || st.Failed != 1 || st.Uncertain != 3 || st.LastDelivered == 0 {
		t.Fatalf("delivery status %+v, %v", st, err)
	}
}

func TestOutboxCallerDeadlineDoesNotRepeatInFlightSend(t *testing.T) {
	ctx, db, b, _ := outboxFixture(t)
	started, release := make(chan struct{}, 2), make(chan struct{})
	w := outboxWorker(t, ctx, db, b, func(w http.ResponseWriter, r *http.Request) {
		started <- struct{}{}
		select {
		case <-release:
			replyWithReceipt(w)
		case <-r.Context().Done():
		}
	})
	runTestOutbox(t, ctx, w)
	caller, cancel := context.WithCancel(ctx)
	defer cancel()
	results := make(chan error, 1)
	go func() { results <- w.Service.SendKey(caller, b.SessionID, "notice", "deadline") }()
	select {
	case <-started:
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	cancel()
	select {
	case err := <-results:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("cancelled caller got %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("caller remained blocked on the bot")
	}
	close(release)
	if err := w.Service.SendKey(ctx, b.SessionID, "notice", "deadline"); err != nil {
		t.Fatal(err)
	}
	if len(started) != 0 {
		t.Fatal("second caller repeated in-flight send")
	}
}

func TestOutboxPauseArchiveAndBindingReplacement(t *testing.T) {
	ctx, db, b, _ := outboxFixture(t)
	w := &worker{Service: New(ctx, db, nil, nil), binding: b}
	id, err := w.enqueueDelivery(ctx, "event-1", "queued")
	if err != nil {
		t.Fatal(err)
	}
	if err := db.SetTelegramConfig(ctx, b.ID, []byte(`{"state":"paused"}`)); err != nil {
		t.Fatal(err)
	}
	if _, _, err := db.ClaimTelegramDelivery(ctx, b.ID, time.Now()); !errors.Is(err, store.ErrTelegramDeliveryInactive) {
		t.Fatalf("paused claim: %v", err)
	}
	if err := db.SetTelegramConfig(ctx, b.ID, b.Config); err != nil {
		t.Fatal(err)
	}
	resumed, _, err := db.ClaimTelegramDelivery(ctx, b.ID, time.Now())
	if err != nil || resumed.ID != id {
		t.Fatalf("resume claim: %+v, %v", resumed, err)
	}
	pending, err := w.enqueueDelivery(ctx, "event-2", "discard this")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.ArchiveSession(ctx, store.ArchiveSessionParams{ID: b.SessionID}); err != nil {
		t.Fatal(err)
	}
	if _, _, err := db.ClaimTelegramDelivery(ctx, b.ID, time.Now()); !errors.Is(err, store.ErrTelegramDeliveryArchived) {
		t.Fatalf("archived claim: %v", err)
	}
	retryAt := time.Now().Add(time.Minute).Truncate(time.Millisecond)
	if err := db.FinishTelegramDelivery(ctx, resumed, store.TelegramPending, 0, retryAt); err != nil {
		t.Fatal(err)
	}
	for _, id := range []int64{resumed.ID, pending} {
		if got, err := db.TelegramDeliveryState(ctx, b.ID, id); err != nil || got != store.TelegramFailed {
			t.Fatalf("archived delivery: %v, %v", got, err)
		}
	}
	if _, err := db.RestoreSession(ctx, store.RestoreSessionParams{ID: b.SessionID}); err != nil {
		t.Fatal(err)
	}
	if err := w.enqueue(ctx, "event-3", "after restore"); err != nil {
		t.Fatal(err)
	}
	if item, wake, err := db.ClaimTelegramDelivery(ctx, b.ID, retryAt.Add(-time.Second)); err != nil || item.ID != 0 || !wake.Equal(retryAt) {
		t.Fatalf("restored binding lost flood wait: %+v, %v, %v", item, wake, err)
	}
	if err := db.DeleteTelegramBinding(ctx, b.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.TelegramDeliveryState(ctx, b.ID, id); !errors.Is(err, store.ErrTelegramDeliveryInactive) {
		t.Fatalf("replaced binding retained its outbox: %v", err)
	}
	b.ID = "replacement"
	if err := db.CreateTelegramBinding(ctx, b); err != nil {
		t.Fatal(err)
	}
	w.binding = b
	if err := w.enqueue(ctx, "event-1", "different text"); err != nil {
		t.Fatalf("old key blocked replacement binding: %v", err)
	}
}

func TestOutboxFailedDialKeepsMessagePending(t *testing.T) {
	ctx, db, binding, _ := outboxFixture(t)
	w := outboxWorker(t, ctx, db, binding, func(rw http.ResponseWriter, _ *http.Request) { replyWithReceipt(rw) })
	offline := httptest.NewServer(nil)
	offline.Close()
	online := w.bot
	w.bot = bot{offline.URL + "/botPRIVATE/"}
	if err := w.enqueue(ctx, "explicit-key-dial-test", "hello"); err != nil {
		t.Fatal(err)
	}
	item, _, err := db.ClaimTelegramDelivery(ctx, binding.ID, time.Now())
	if err != nil || item.ID == 0 {
		t.Fatalf("claim: %+v %v", item, err)
	}
	if err := w.deliverOutboxChunk(ctx, item); err != nil {
		t.Fatal(err)
	}
	counts, err := db.TelegramDeliveryCounts(ctx, binding.ID)
	if err != nil || counts.Pending != 1 || counts.Uncertain != 0 {
		t.Fatalf("after failed dial: %+v %v", counts, err)
	}
	w.bot = online
	runTestOutbox(t, ctx, w)
	if err := w.Service.SendKey(ctx, binding.SessionID, "hello", "dial-test"); err != nil {
		t.Fatal(err)
	}
}
