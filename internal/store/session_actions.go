package store

import (
	"context"
	"database/sql"
	"fmt"
)

// SessionActionMutation commits the state represented by an action event in
// the same transaction as that event.
type SessionActionMutation struct {
	Clear        bool
	RunID        string
	QueueItemID  string
	OccurrenceID string
	Error        string
}

func applySessionAction(ctx context.Context, tx *sql.Tx, event Event, action SessionActionMutation) error {
	now := formatTime(event.CreatedAt)
	if action.Clear || action.RunID != "" {
		status := SessionStatusRunning
		if action.Clear {
			status = SessionStatusIdle
		}
		result, err := tx.ExecContext(ctx, `UPDATE sessions SET status = ?, updated_at = ?,
			completed_at = CASE WHEN ? AND status = 'idle' THEN completed_at ELSE NULL END,
			provider_session_id = CASE WHEN ? THEN NULL ELSE provider_session_id END
			WHERE id = ? AND status != 'running' AND archived_at IS NULL`,
			status, now, action.Clear, action.Clear, event.SessionID)
		if err := requireSessionActionUpdate(result, err); err != nil {
			return err
		}
	}
	if action.QueueItemID == "" {
		return nil
	}
	queueStatus := QueuedMessageStatusSent
	if action.Error != "" {
		queueStatus = QueuedMessageStatusRemoved
	}
	result, err := tx.ExecContext(ctx, `UPDATE queued_messages SET status = ?, updated_at = ?
		WHERE id = ? AND session_id = ? AND status = 'sending'`,
		queueStatus, now, action.QueueItemID, event.SessionID)
	if err := requireSessionActionUpdate(result, err); err != nil {
		return err
	}
	if action.OccurrenceID == "" {
		return nil
	}
	status := "completed"
	var completedAt any = now
	if action.RunID != "" {
		status = "running"
		completedAt = nil
	} else if action.Error != "" {
		status = "failed"
	}
	result, err = tx.ExecContext(ctx, `UPDATE schedule_occurrences SET status = ?, run_id = ?,
		started_at = ?, completed_at = ?, error = ?
		WHERE id = ? AND queue_message_id = ? AND status = 'queued'`,
		status, action.RunID, now, completedAt, action.Error, action.OccurrenceID, action.QueueItemID)
	return requireSessionActionUpdate(result, err)
}

func requireSessionActionUpdate(result sql.Result, err error) error {
	if err != nil {
		return err
	}
	rows, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if rows != 1 {
		return fmt.Errorf("%w: session action target changed", ErrInvalidArgument)
	}
	return nil
}
