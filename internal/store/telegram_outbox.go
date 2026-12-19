package store

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"
)

var (
	ErrTelegramDeliveryConflict = errors.New("Telegram delivery key already has different text.")
	ErrTelegramDeliveryInactive = errors.New("Telegram binding is inactive.")
	ErrTelegramDeliveryArchived = errors.New("Telegram session is archived.")
)

type TelegramDeliveryState string

const (
	TelegramPending         TelegramDeliveryState = "pending"
	TelegramSending         TelegramDeliveryState = "sending"
	TelegramSent            TelegramDeliveryState = "sent"
	TelegramFailed          TelegramDeliveryState = "failed"
	TelegramUncertain       TelegramDeliveryState = "uncertain"
	TelegramLegacyUncertain TelegramDeliveryState = "legacy_uncertain"
)

type TelegramDelivery struct {
	Photo    []byte
	ID       int64
	Chunk    int
	Attempts int
	Text     string
}

type TelegramDeliveryCounts struct {
	Pending, Failed, Uncertain int
	LastDelivered              int64
}

func telegramDeliveryActive(ctx context.Context, tx *sql.Tx, binding string) error {
	var state string
	var archived bool
	err := tx.QueryRowContext(ctx, `SELECT COALESCE(json_extract(b.config,'$.state'),''), s.archived_at IS NOT NULL
		FROM telegram_bindings b JOIN sessions s ON s.id=b.session_id WHERE b.binding_id=?`, binding).Scan(&state, &archived)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		return ErrTelegramDeliveryInactive
	case err != nil:
		return err
	case archived:
		return ErrTelegramDeliveryArchived
	case state != "connected":
		return ErrTelegramDeliveryInactive
	default:
		return nil
	}
}

// EnqueueTelegramDelivery records the key, content fingerprint and every
// chunk in one transaction. Legacy reservations occupy the same chunk keys.
func (s *Store) EnqueueTelegramDelivery(ctx context.Context, binding, key string, fingerprint []byte, chunks []string, photo []byte) (int64, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer rollback(tx)
	if err := telegramDeliveryActive(ctx, tx, binding); err != nil {
		return 0, err
	}

	var id int64
	var existing []byte
	err = tx.QueryRowContext(ctx, `SELECT id, fingerprint FROM telegram_outbox WHERE binding_id=? AND delivery_key=?`,
		binding, key).Scan(&id, &existing)
	if err == nil {
		if !bytes.Equal(existing, fingerprint) {
			return 0, ErrTelegramDeliveryConflict
		}
		return id, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return 0, err
	}

	if err = tx.QueryRowContext(ctx, `INSERT INTO telegram_outbox(binding_id, delivery_key, fingerprint, state)
		VALUES (?, ?, ?, 'pending') RETURNING id`, binding, key, fingerprint).Scan(&id); err != nil {
		return 0, err
	}
	state := TelegramSent
	for i, chunk := range chunks {
		var data []byte
		if i == 0 {
			data = photo
		}
		var message sql.NullInt64
		err := tx.QueryRowContext(ctx, `SELECT message_id FROM telegram_deliveries WHERE binding_id=? AND delivery_key=?`,
			binding, fmt.Sprintf("%s-%d", key, i)).Scan(&message)
		switch {
		case errors.Is(err, sql.ErrNoRows):
			state = TelegramPending
		case err != nil:
			return 0, err
		case !message.Valid:
			// Its acceptance is unknown, so the logical delivery must stop.
			state = TelegramLegacyUncertain
		default:
			chunk = ""
		}
		if state == TelegramLegacyUncertain {
			if _, err := tx.ExecContext(ctx, `DELETE FROM telegram_outbox_chunks WHERE delivery_id=?`, id); err != nil {
				return 0, err
			}
			break
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO telegram_outbox_chunks(delivery_id, nth, text, message_id, photo)
			VALUES (?, ?, ?, ?, ?)`, id, i, chunk, message, data); err != nil {
			return 0, err
		}
	}
	if state != TelegramPending {
		if _, err := tx.ExecContext(ctx, `UPDATE telegram_outbox SET state=? WHERE id=?`, state, id); err != nil {
			return 0, err
		}
	}
	return id, tx.Commit()
}

func (s *Store) TelegramDeliveryState(ctx context.Context, binding string, id int64) (TelegramDeliveryState, error) {
	var state TelegramDeliveryState
	err := s.db.QueryRowContext(ctx, `SELECT state FROM telegram_outbox WHERE binding_id=? AND id=?`, binding, id).Scan(&state)
	if errors.Is(err, sql.ErrNoRows) {
		return state, ErrTelegramDeliveryInactive
	}
	return state, err
}

// ClaimTelegramDelivery claims only the next chunk of the oldest pending
// delivery. The commit precedes all network I/O.
func (s *Store) ClaimTelegramDelivery(ctx context.Context, binding string, now time.Time) (TelegramDelivery, time.Time, error) {
	var item TelegramDelivery
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return item, time.Time{}, err
	}
	defer rollback(tx)
	if err := telegramDeliveryActive(ctx, tx, binding); err != nil {
		return item, time.Time{}, err
	}
	var state TelegramDeliveryState
	err = tx.QueryRowContext(ctx, `SELECT id, attempts, state FROM telegram_outbox
		WHERE binding_id=? AND state IN ('pending','sending') ORDER BY id LIMIT 1`, binding).Scan(&item.ID, &item.Attempts, &state)
	if errors.Is(err, sql.ErrNoRows) {
		return item, time.Time{}, nil
	}
	if err != nil {
		return item, time.Time{}, err
	}
	if state == TelegramSending {
		return TelegramDelivery{}, time.Time{}, nil
	}
	// A flood wait is bot-wide. An archived message's cooldown still applies
	// if the same binding resumes before the wait has elapsed.
	var retryAt int64
	if err := tx.QueryRowContext(ctx, `SELECT COALESCE(max(retry_at),0)
		FROM telegram_outbox WHERE binding_id=? AND retry_at>?`, binding, now.UnixMilli()).Scan(&retryAt); err != nil {
		return item, time.Time{}, err
	}
	if retryAt > 0 {
		return TelegramDelivery{}, time.UnixMilli(retryAt), nil
	}
	if err := tx.QueryRowContext(ctx, `SELECT nth, text, photo FROM telegram_outbox_chunks
		WHERE delivery_id=? AND message_id IS NULL ORDER BY nth LIMIT 1`, item.ID).Scan(&item.Chunk, &item.Text, &item.Photo); err != nil {
		return item, time.Time{}, err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE telegram_outbox SET state='sending' WHERE id=?`, item.ID); err != nil {
		return item, time.Time{}, err
	}
	return item, time.Time{}, tx.Commit()
}

// FinishTelegramDelivery persists a network outcome. A confirmed chunk
// advances the same delivery to its next chunk, if any.
func (s *Store) FinishTelegramDelivery(ctx context.Context, item TelegramDelivery, state TelegramDeliveryState, messageID int64, retryAt time.Time) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer rollback(tx)
	var archived bool
	if err := tx.QueryRowContext(ctx, `SELECT archived FROM telegram_outbox WHERE id=? AND state='sending'`, item.ID).Scan(&archived); err != nil {
		return err
	}
	attempts, retryMillis := 0, int64(0)
	switch state {
	case TelegramSent:
		if _, err := tx.ExecContext(ctx, `UPDATE telegram_outbox_chunks SET text='', photo=NULL, message_id=?, delivered_at=?
			WHERE delivery_id=? AND nth=?`, messageID, s.now().Unix(), item.ID, item.Chunk); err != nil {
			return err
		}
		var more bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM telegram_outbox_chunks WHERE delivery_id=? AND message_id IS NULL)`,
			item.ID).Scan(&more); err != nil {
			return err
		}
		if more {
			state = TelegramPending
		}
	case TelegramPending:
		attempts, retryMillis = item.Attempts+1, retryAt.UnixMilli()
	}
	if archived && state == TelegramPending {
		state = TelegramFailed
	}
	if state == TelegramFailed || state == TelegramUncertain {
		if _, err := tx.ExecContext(ctx, `UPDATE telegram_outbox_chunks SET text='' WHERE delivery_id=? AND message_id IS NULL`, item.ID); err != nil {
			return err
		}
	}
	if _, err := tx.ExecContext(ctx, `UPDATE telegram_outbox SET state=?, attempts=?, retry_at=? WHERE id=?`,
		state, attempts, retryMillis, item.ID); err != nil {
		return err
	}
	return tx.Commit()
}

// RecoverTelegramOutbox runs once before a binding's sender starts. A crashed
// attempt could have reached Telegram even when no receipt made it to SQLite.
func (s *Store) RecoverTelegramOutbox(ctx context.Context, binding string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer rollback(tx)
	if _, err := tx.ExecContext(ctx, `UPDATE telegram_outbox_chunks SET text='' WHERE message_id IS NULL AND delivery_id IN
		(SELECT id FROM telegram_outbox WHERE binding_id=? AND state='sending')`, binding); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE telegram_outbox SET state='uncertain' WHERE binding_id=? AND state='sending'`, binding); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Store) TelegramDeliveryCounts(ctx context.Context, binding string) (TelegramDeliveryCounts, error) {
	var counts TelegramDeliveryCounts
	err := s.db.QueryRowContext(ctx, `SELECT
		count(*) FILTER (WHERE state IN ('pending','sending')),
		count(*) FILTER (WHERE state='failed'),
		count(*) FILTER (WHERE state='uncertain'),
		(SELECT COALESCE(max(delivered_at),0) FROM telegram_outbox_chunks c
		 JOIN telegram_outbox d ON d.id=c.delivery_id WHERE d.binding_id=?)
		FROM telegram_outbox WHERE binding_id=?`, binding, binding).Scan(&counts.Pending, &counts.Failed, &counts.Uncertain, &counts.LastDelivered)
	return counts, err
}
