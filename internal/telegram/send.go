package telegram

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/threave-io/threave/internal/store"
)

const MaxMessageBytes = 32 * 1024

var ErrNotConnected = errors.New("Connect or resume Telegram in this session’s settings before sending.")
var ErrDeliveryKeyConflict = store.ErrTelegramDeliveryConflict
var errDeliveryUncertain = errors.New("Telegram delivery unconfirmed. Check the chat before resending.")
var errDeliveryFailed = errors.New("Telegram delivery failed. Check the chat for any earlier parts of the message.")

type outboundMessage struct {
	photo     []byte
	ctx       context.Context
	text, key string
	result    chan enqueueResult
}

type enqueueResult struct {
	id  int64
	err error
}

func (s *Service) Send(ctx context.Context, sessionID, text string) error {
	return s.SendKey(ctx, sessionID, text, "")
}

// SendKey waits for every chunk to be confirmed. After the enqueue commits,
// delivery can continue independently of the caller's deadline.
func (s *Service) SendKey(ctx context.Context, sessionID, text, key string) error {
	return s.sendKey(ctx, sessionID, text, key, "", nil)
}

func (s *Service) sendKey(ctx context.Context, sessionID, text, key, expectedBinding string, photo []byte) error {
	if sessionID == "" || (strings.TrimSpace(text) == "" && len(photo) == 0) || len(text) > MaxMessageBytes || !utf8.ValidString(text) {
		return errors.New("Telegram requires a nonempty session and valid UTF-8 message of up to 32 KiB.")
	}
	if len(key) > 200 || (key != "" && strings.TrimSpace(key) == "") || !utf8.ValidString(key) || strings.ContainsRune(key, 0) {
		return errors.New("Provide a nonblank Telegram delivery key of up to 200 bytes.")
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()

	// Settings operations can hold this lock while validating a bot. Keep
	// their network waits outside the explicit send's own deadline.
	for !s.mu.TryLock() {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(25 * time.Millisecond):
		}
	}
	var target *worker
	for _, w := range s.workers {
		if w.binding.SessionID == sessionID && w.status.State == "connected" &&
			(expectedBinding == "" || expectedBinding == w.binding.ID) {
			target = w
			break
		}
	}
	s.mu.Unlock()
	if target == nil {
		return ErrNotConnected
	}

	if key == "" {
		key = "explicit-" + randomID(16)
	} else {
		key = "explicit-key-" + key
	}
	msg := outboundMessage{photo: photo, ctx: ctx, text: text, key: key, result: make(chan enqueueResult, 1)}
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-target.done:
		return ErrNotConnected
	case target.outbound <- msg:
	}

	var result enqueueResult
	select {
	case result = <-msg.result:
	case <-ctx.Done():
		return fmt.Errorf("%w %w", errDeliveryUncertain, ctx.Err())
	}
	if result.err != nil {
		return result.err
	}
	return s.waitForDelivery(ctx, target, result.id)
}

func (w *worker) sendExplicit(ctx context.Context) error {
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case msg := <-w.outbound:
			enqueueCtx, cancel := context.WithCancel(msg.ctx)
			stop := context.AfterFunc(ctx, cancel)
			id, err := w.enqueuePhoto(enqueueCtx, msg.key, msg.text, msg.photo)
			stop()
			cancel()
			msg.result <- enqueueResult{id: id, err: err}
		}
	}
}

func (s *Service) waitForDelivery(ctx context.Context, target *worker, id int64) error {
	tick := time.NewTicker(100 * time.Millisecond)
	defer tick.Stop()
	done := target.done
	for {
		state, err := s.db.TelegramDeliveryState(ctx, target.binding.ID, id)
		if ctx.Err() != nil {
			return fmt.Errorf("%w %w", errDeliveryUncertain, ctx.Err())
		}
		if err != nil {
			return errDeliveryUncertain
		}
		switch state {
		case store.TelegramSent:
			return nil
		case store.TelegramFailed:
			return errDeliveryFailed
		case store.TelegramUncertain, store.TelegramLegacyUncertain:
			return errDeliveryUncertain
		}
		if done == nil {
			return errDeliveryUncertain
		}
		select {
		case <-ctx.Done():
			return fmt.Errorf("%w %w", errDeliveryUncertain, ctx.Err())
		case <-done:
			// Check the persisted outcome once more after the worker shuts down.
			done = nil
		case <-tick.C:
		}
	}
}
