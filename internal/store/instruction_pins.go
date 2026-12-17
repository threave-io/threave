package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
)

const (
	EventTypeInstructionPinned   = "session.instruction_pinned"
	EventTypeInstructionUnpinned = "session.instruction_unpinned"
)

// ErrInstructionPinUnchanged means that a valid instruction pin change already
// matches the projection and did not create a new event.
var ErrInstructionPinUnchanged = errors.New("store: instruction pin unchanged")

type InstructionPin struct {
	MessageSeq int64  `json:"message_seq"`
	Text       string `json:"text"`
	PinSeq     int64  `json:"pin_seq"`
}

// ListInstructionPins returns the active pins in the order they were pinned.
func (s *Store) ListInstructionPins(ctx context.Context, sessionID string) ([]InstructionPin, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT pins.message_seq, messages.payload_json -> '$.text', pins.pin_seq
		FROM session_instruction_pins AS pins
		JOIN events AS messages ON messages.session_id = pins.session_id AND messages.seq = pins.message_seq
		WHERE pins.session_id = ?
		ORDER BY pins.pin_seq`, sessionID)
	if err != nil {
		return nil, fmt.Errorf("list instruction pins: %w", err)
	}
	defer rows.Close()

	pins := make([]InstructionPin, 0)
	for rows.Next() {
		var pin InstructionPin
		var textJSON string
		if err := rows.Scan(&pin.MessageSeq, &textJSON, &pin.PinSeq); err != nil {
			return nil, fmt.Errorf("scan instruction pin: %w", err)
		}
		if err := json.Unmarshal([]byte(textJSON), &pin.Text); err != nil {
			return nil, fmt.Errorf("decode instruction pin text: %w", err)
		}
		pins = append(pins, pin)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read instruction pins: %w", err)
	}
	return pins, nil
}

type instructionPinChange struct {
	MessageSeq int64 `json:"message_seq"`
}

func applyInstructionPinChange(ctx context.Context, tx *sql.Tx, event Event, change instructionPinChange) error {
	var archived bool
	if err := tx.QueryRowContext(ctx, `SELECT archived_at IS NOT NULL FROM sessions WHERE id = ?`, event.SessionID).Scan(&archived); err != nil {
		return fmt.Errorf("check instruction pin session: %w", err)
	}
	if archived {
		return fmt.Errorf("%w: archived session cannot change instruction pins", ErrInvalidArgument)
	}
	var eventType, role, status string
	var textJSON sql.NullString
	err := tx.QueryRowContext(ctx, `SELECT type, COALESCE(role, ''), status, payload_json -> '$.text'
		FROM events WHERE session_id = ? AND seq = ? AND id != ?`, event.SessionID, change.MessageSeq, event.ID).
		Scan(&eventType, &role, &status, &textJSON)
	if errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("%w: message %s/%d", ErrNotFound, event.SessionID, change.MessageSeq)
	}
	if err != nil {
		return fmt.Errorf("get instruction pin message: %w", err)
	}
	if change.MessageSeq >= event.Seq {
		return fmt.Errorf("%w: message_seq must identify an earlier event", ErrInvalidArgument)
	}
	var text string
	if eventType != "user.message.completed" || role != "user" || EventStatus(status) != EventStatusCompleted ||
		!textJSON.Valid || json.Unmarshal([]byte(textJSON.String), &text) != nil || strings.TrimSpace(text) == "" {
		return fmt.Errorf("%w: instruction pin requires a completed user message with text", ErrInvalidArgument)
	}

	var result sql.Result
	if event.Type == EventTypeInstructionPinned {
		result, err = tx.ExecContext(ctx, `INSERT INTO session_instruction_pins (session_id, message_seq, pin_seq)
			VALUES (?, ?, ?) ON CONFLICT (session_id, message_seq) DO NOTHING`,
			event.SessionID, change.MessageSeq, event.Seq)
	} else {
		result, err = tx.ExecContext(ctx, `DELETE FROM session_instruction_pins WHERE session_id = ? AND message_seq = ?`,
			event.SessionID, change.MessageSeq)
	}
	if err != nil {
		return fmt.Errorf("save instruction pin: %w", err)
	}
	affected, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("check instruction pin change: %w", err)
	}
	if affected == 0 {
		return ErrInstructionPinUnchanged
	}
	return nil
}
