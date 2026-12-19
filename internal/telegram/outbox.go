package telegram

import (
	"context"
	"crypto/sha256"
	"errors"
	"time"
	"unicode/utf8"

	"github.com/threave-io/threave/internal/store"
)

type DeliveryHealth struct {
	Pending       int   `json:"pending"`
	Failed        int   `json:"failed"`
	LastDelivered int64 `json:"last_delivered,omitempty"`
}

func (s *Service) deliveryStatus(ctx context.Context, binding string, st *Status) error {
	counts, err := s.db.TelegramDeliveryCounts(ctx, binding)
	if err != nil {
		return storage
	}
	st.Pending = counts.Pending
	st.Failed = counts.Failed
	st.Uncertain += counts.Uncertain
	st.LastDelivered = counts.LastDelivered
	return nil
}

func telegramChunk(text string) string {
	if len(text) <= 3800 {
		return text
	}
	n := 3800
	for !utf8.RuneStart(text[n]) {
		n--
	}
	return text[:n]
}

func (w *worker) enqueue(ctx context.Context, key, text string) error {
	if text == "" {
		return nil
	}
	_, err := w.enqueueDelivery(ctx, key, text)
	return err
}

func (w *worker) enqueueDelivery(ctx context.Context, key, text string) (int64, error) {
	return w.enqueuePhoto(ctx, key, text, nil)
}

func (w *worker) enqueuePhoto(ctx context.Context, key, text string, photo []byte) (int64, error) {
	fingerprint := sha256.Sum256([]byte(text))
	var chunks []string
	if len(photo) > 0 {
		digest := sha256.Sum256(photo)
		// The non-UTF-8 prefix separates image keys from legacy text-only fingerprints.
		fingerprint = sha256.Sum256(append(append([]byte{0xff}, digest[:]...), fingerprint[:]...))
		// A separate text chunk preserves long messages without caption truncation.
		chunks = append(chunks, "")
	}
	for text != "" {
		chunk := telegramChunk(text)
		chunks = append(chunks, chunk)
		text = text[len(chunk):]
	}
	id, err := w.db.EnqueueTelegramDelivery(ctx, w.binding.ID, key, fingerprint[:], chunks, photo)
	switch {
	case err == nil:
		return id, nil
	case errors.Is(err, store.ErrTelegramDeliveryConflict):
		return 0, ErrDeliveryKeyConflict
	case errors.Is(err, store.ErrTelegramDeliveryArchived):
		return 0, archived
	case errors.Is(err, store.ErrTelegramDeliveryInactive):
		return 0, ErrNotConnected
	case ctx.Err() != nil:
		return 0, ctx.Err()
	default:
		return 0, storage
	}
}

// Only one sender drains a binding. Database failures delay the sender and
// trigger recovery of any recorded attempt before it makes another request.
func (w *worker) deliverOutbox(ctx context.Context) error {
	var nextSend time.Time
	recovering := true
	for ctx.Err() == nil {
		delay := 250 * time.Millisecond
		switch {
		case recovering:
			recovering = w.db.RecoverTelegramOutbox(ctx, w.binding.ID) != nil
			if !recovering {
				continue
			}
			delay = time.Second
		case time.Until(nextSend) > 0:
			delay = time.Until(nextSend)
		default:
			item, retryAt, err := w.db.ClaimTelegramDelivery(ctx, w.binding.ID, time.Now())
			switch {
			case errors.Is(err, store.ErrTelegramDeliveryArchived):
				return archived
			case errors.Is(err, store.ErrTelegramDeliveryInactive):
				// The supervisor owns binding lifecycle.
				delay = time.Second
			case err != nil:
				delay = time.Second
				recovering = true
			case item.ID != 0:
				nextSend = time.Now().Add(time.Second)
				recovering = w.deliverOutboxChunk(ctx, item) != nil
				continue
			case !retryAt.IsZero():
				// Recheck lifecycle even during a long flood wait.
				delay = min(time.Until(retryAt), time.Second)
			}
		}
		timer := time.NewTimer(delay)
		select {
		case <-ctx.Done():
		case <-timer.C:
		}
		timer.Stop()
	}
	return ctx.Err()
}

func (w *worker) deliverOutboxChunk(ctx context.Context, item store.TelegramDelivery) error {
	var msg struct {
		ID int64 `json:"message_id"`
	}
	state := store.TelegramUncertain
	var retryAt time.Time
	muted, err := w.db.SessionMuted(ctx, w.binding.SessionID)
	if err != nil || ctx.Err() != nil {
		// No request has started, so it is safe to return this chunk to pending.
		state = store.TelegramPending
		retryAt = time.Now().Add(time.Second)
	} else {
		sendCtx, cancel := context.WithTimeout(ctx, 12*time.Second)
		if len(item.Photo) > 0 {
			err = w.photo(sendCtx, w.status.Sender, muted, item.Photo, &msg)
		} else {
			err = w.call(sendCtx, "sendMessage", fields{"chat_id": w.status.Sender, "text": item.Text, "disable_notification": muted}, &msg)
		}
		cancel()
		switch {
		case err == nil && msg.ID > 0:
			state = store.TelegramSent
		case safeSendRetry(err) || errors.Is(err, dialFailure):
			delay, _ := retryDelay(err, item.Attempts)
			state = store.TelegramPending
			retryAt = time.Now().Add(delay).Add(time.Millisecond - 1)
		case sendRejected(err):
			state = store.TelegramFailed
		}
	}
	// A pause or shutdown can cancel the request. Save whatever we learned even
	// when the worker context is already cancelled.
	saveCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
	defer cancel()
	return w.db.FinishTelegramDelivery(saveCtx, item, state, msg.ID, retryAt)
}
