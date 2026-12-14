package store

import (
	"context"
	"database/sql"
	"errors"
)

// TelegramFinalText intentionally includes an empty last message. Falling back
// to earlier commentary would turn a silent check-in into a notification.
func (s *Store) TelegramFinalText(ctx context.Context, sessionID, runID string, terminalSeq int64) (string, error) {
	var text string
	err := s.db.QueryRowContext(ctx, `
 SELECT COALESCE(json_extract(payload_json,'$.text'),'')
 FROM events WHERE session_id=? AND type='agent.message.completed'
 AND role='assistant' AND seq<? AND json_extract(payload_json,'$.run_id')=?
 ORDER BY seq DESC LIMIT 1`, sessionID, terminalSeq, runID).Scan(&text)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return text, err
}
