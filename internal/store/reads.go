package store

import (
	"context"
	"database/sql"
)

// MarkSessionsRead advances the shared cursor without creating new activity.
// An empty id selects all unarchived sessions. A nil through uses the durable
// head at the time of the write. Browsers supply the sequence actually viewed.
func (s *Store) MarkSessionsRead(ctx context.Context, id string, through *int64) (map[string]int64, error) {
	if through != nil && (*through <= 0 || id == "") {
		return nil, ErrInvalidArgument
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	scope := " WHERE id = ?"
	args := []any{id}
	if id == "" {
		scope = " WHERE archived_at IS NULL"
		args = nil
	}
	rows, err := tx.QueryContext(ctx, `UPDATE sessions
        SET read_seq = MAX(read_seq, MIN(last_durable_event_seq, COALESCE(?, last_durable_event_seq)))`+scope+
		` RETURNING id, read_seq`, append([]any{through}, args...)...)
	if err != nil {
		return nil, err
	}
	result, err := scanReadPositions(rows)
	if err != nil {
		return nil, err
	}
	if id != "" && len(result) == 0 {
		return nil, ErrNotFound
	}
	_, err = tx.ExecContext(ctx, `DELETE FROM notification_attention
        WHERE session_id IN (SELECT id FROM sessions`+scope+`)
        AND seq <= (SELECT read_seq FROM sessions WHERE id = notification_attention.session_id)`, args...)
	if err != nil {
		return nil, err
	}
	return result, tx.Commit()
}

func (s *Store) SessionReadPositions(ctx context.Context) (map[string]int64, error) {
	rows, err := s.db.QueryContext(ctx, "SELECT id, read_seq FROM sessions WHERE read_seq > 0 AND archived_at IS NULL")
	if err != nil {
		return nil, err
	}
	return scanReadPositions(rows)
}

func scanReadPositions(rows *sql.Rows) (map[string]int64, error) {
	defer rows.Close()
	result := map[string]int64{}
	for rows.Next() {
		var id string
		var seq int64
		if err := rows.Scan(&id, &seq); err != nil {
			return nil, err
		}
		result[id] = seq
	}
	return result, rows.Err()
}
