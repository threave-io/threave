package store

import (
	"context"
	"database/sql"
	"errors"
)

// GeneratedPhoto selects only the last successful top-level generation before this
// run's terminal event. Screenshots, user uploads and other tool results stay private.
func (s *Store) GeneratedPhoto(ctx context.Context, session, run string, terminal int64) ([]byte, error) {
	var seq int64
	err := s.db.QueryRowContext(ctx, `SELECT e.seq FROM events e
		JOIN event_blobs b ON b.event_id=e.id AND b.kind='tool-content' AND b.item_index=0
		WHERE e.session_id=? AND e.seq<? AND e.type='tool.call.completed' AND e.status='completed'
		AND e.seq >= COALESCE((SELECT start_seq FROM dashboard_runs WHERE id=? AND session_id=e.session_id),0)
        AND e.role='assistant' AND json_extract(e.payload_json,'$.run_id')=?
		AND json_extract(e.payload_json,'$.item_type')='imageGeneration'
		AND COALESCE(json_extract(e.payload_json,'$.parent_tool_use_id'),'')=''
		ORDER BY e.seq DESC LIMIT 1`, session, terminal, run, run).Scan(&seq)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	blob, err := s.GetEventBlob(ctx, session, seq, "tool-content", 0)
	return blob.Data, err
}

// AttachSMSPhoto can only address the incoming message for the specified run.
// No caller-supplied phone number or conversation ID is accepted.
func (s *Store) AttachSMSPhoto(ctx context.Context, session, run string, photo []byte) error {
	result, err := s.db.ExecContext(ctx, `UPDATE twilio_inbox SET photo=? WHERE state='queued'
		AND id=(SELECT json_extract(e.payload_json,'$.twilio_inbound') FROM events e
		WHERE e.session_id=? AND e.type='user.message.completed' AND json_extract(e.payload_json,'$.run_trigger')='twilio'
		AND json_extract(e.payload_json,'$.run_id')=?)`, photo, session, run)
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err == nil && n == 0 {
		return ErrNotFound
	}
	return err
}
