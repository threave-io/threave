package telegram

import (
	"context"
	"errors"
	"strings"

	"github.com/threave-io/threave/internal/channels"
	"github.com/threave-io/threave/internal/store"
)

var ErrDeliveryPolicy = errors.New("This schedule does not allow explicit Telegram sends. Choose Explicit only to enable them.")
var ErrRunMismatch = errors.New("Telegram send must use the current run’s session.")

// SendForRun checks the saved occurrence, never a schedule edited after enqueue.
// A managed run cannot override the original binding by selecting another session.
func (s *Service) SendForRun(ctx context.Context, sessionID, runID, text, key string) error {
	return s.SendPhotoForRun(ctx, sessionID, runID, text, key, nil)
}

func (s *Service) SendPhotoForRun(ctx context.Context, sessionID, runID, text, key string, photo []byte) error {
	if len(photo) > 0 {
		if err := channels.ValidatePhoto(photo); err != nil {
			return err
		}
	}
	if runID == "" {
		return s.sendKey(ctx, sessionID, text, key, "", photo)
	}
	run, err := s.db.GetRun(ctx, runID)
	if err != nil || run.SessionID != sessionID {
		return ErrRunMismatch
	}
	mode, binding, err := s.db.TelegramRunDelivery(ctx, sessionID, runID)
	if err != nil {
		return storage
	}
	switch mode {
	case "":
		return s.sendKey(ctx, sessionID, text, key, "", photo)
	case store.TelegramDeliveryExplicit:
		if binding == "" {
			return ErrNotConnected
		}
		return s.sendKey(ctx, sessionID, text, key, binding, photo)
	default:
		return ErrDeliveryPolicy
	}
}

// Final-only runs never become live display runs. Looking up the durable answer
// at completion also covers a restart between the message and terminal events.
func (d *display) scheduledFinal(ctx context.Context, runID, key string, seq int64) error {
	mode, binding, err := d.db.TelegramRunDelivery(ctx, d.binding.SessionID, runID)
	if err != nil {
		return storage
	}
	if mode != store.TelegramDeliveryFinal || binding == "" || binding != d.binding.ID {
		return nil
	}
	text, err := d.db.TelegramFinalText(ctx, d.binding.SessionID, runID, seq)
	if err != nil {
		return storage
	}
	if err := d.generatedPhoto(ctx, runID, key, seq); err != nil {
		return err
	}
	if strings.TrimSpace(text) == "" {
		return nil
	}
	return d.enqueue(ctx, key, text)
}
