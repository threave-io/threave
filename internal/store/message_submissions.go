package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
)

// Unknown is deliberately durable: a crashed handler must never allow a retry
// to launch the same work again. Canonical events/queue rows settle acceptance.
type MessageSubmission struct {
	State       string          `json:"state"`
	HTTPStatus  int             `json:"http_status"`
	Response    json.RawMessage `json:"response"`
	RequestHash string          `json:"-"`
	TargetRunID string          `json:"target_run_id,omitempty"`
	RunEnded    bool            `json:"run_ended,omitempty"`
}

// This completed failure occurs before the agent is launched. Keep the
// fingerprint reserved, but allow an explicit retry if no durable effect
// exists. Unfinished handlers and ambiguous provider deliveries stay unknown.
const retryableMessageSubmission = `state = 'unknown'
 AND http_status = 500
 AND json_extract(response_json, '$.error') = 'failed to persist user message'
 AND NOT EXISTS (
   SELECT 1 FROM events
   WHERE events.session_id = message_submissions.session_id
     AND json_extract(events.payload_json, '$.client_submission_id') = message_submissions.client_id
 )
 AND NOT EXISTS (
   SELECT 1 FROM queued_messages
   WHERE queued_messages.session_id = message_submissions.session_id
     AND source_kind = 'manual' AND source_id = message_submissions.client_id
 )`

func (s *Store) ClaimMessageSubmission(ctx context.Context, sessionID, clientID, hash string) (MessageSubmission, bool, error) {
	result, err := s.db.ExecContext(ctx, `INSERT INTO message_submissions (session_id, client_id, request_hash) VALUES (?, ?, ?) ON CONFLICT(session_id, client_id) DO NOTHING`, sessionID, clientID, hash)
	if err != nil {
		return MessageSubmission{}, false, err
	}
	count, err := result.RowsAffected()
	if err != nil {
		return MessageSubmission{}, false, err
	}
	if count == 0 {
		// One retry may reclaim a definite pre-delivery failure. Resetting the
		// receipt atomically makes concurrent retries observe an unknown claim.
		result, err = s.db.ExecContext(ctx, `UPDATE message_submissions
 SET state = 'unknown', http_status = 0, response_json = '{}'
 WHERE session_id = ? AND client_id = ? AND request_hash = ? AND (`+retryableMessageSubmission+`)`, sessionID, clientID, hash)
		if err != nil {
			return MessageSubmission{}, false, err
		}
		count, err = result.RowsAffected()
		if err != nil {
			return MessageSubmission{}, false, err
		}
	}
	record, err := s.GetMessageSubmission(ctx, sessionID, clientID)
	return record, count == 1, err
}

func (s *Store) CompleteMessageSubmission(ctx context.Context, sessionID, clientID string, status int, response []byte) error {
	state := "unknown"
	if status >= 200 && status < 300 {
		state = "accepted"
	}
	if status >= 400 && status < 500 {
		state = "rejected"
	}
	_, err := s.db.ExecContext(ctx, `UPDATE message_submissions SET state = ?, http_status = ?, response_json = ? WHERE session_id = ? AND client_id = ?`, state, status, string(response), sessionID, clientID)
	return err
}

func (s *Store) GetMessageSubmission(ctx context.Context, sessionID, clientID string) (MessageSubmission, error) {
	var record MessageSubmission
	var raw string
	err := s.db.QueryRowContext(ctx, `SELECT CASE WHEN `+retryableMessageSubmission+` THEN 'not_received' ELSE state END,
 http_status, response_json, request_hash FROM message_submissions WHERE session_id = ? AND client_id = ?`, sessionID, clientID).Scan(&record.State, &record.HTTPStatus, &raw, &record.RequestHash)
	if errors.Is(err, sql.ErrNoRows) {
		return MessageSubmission{}, ErrNotFound
	}
	if err != nil {
		return MessageSubmission{}, err
	}
	record.Response = json.RawMessage(raw)
	if record.State == "accepted" {
		return record, nil
	}
	var acceptedAs, action, runID, status string
	err = s.db.QueryRowContext(ctx, `SELECT 'action', json_extract(payload_json, '$.action'),
 COALESCE(json_extract(payload_json, '$.run_id'), ''), json_extract(payload_json, '$.status')
 FROM events WHERE session_id = ? AND type = 'session.action.completed'
 AND json_extract(payload_json, '$.client_submission_id') = ? AND json_extract(payload_json, '$.queue_item_id') IS NULL
 UNION ALL SELECT CASE WHEN json_extract(payload_json, '$.delivery') = 'steer' THEN 'steered' ELSE 'run' END, '', '', ''
 FROM events WHERE session_id = ? AND type = 'user.message.completed' AND json_extract(payload_json, '$.client_submission_id') = ?
 UNION ALL SELECT 'queued', '', '', '' FROM queued_messages WHERE session_id = ? AND source_kind = 'manual' AND source_id = ? LIMIT 1`,
		sessionID, clientID, sessionID, clientID, sessionID, clientID).Scan(&acceptedAs, &action, &runID, &status)
	if err == nil {
		record.State = "accepted"
		record.HTTPStatus = 202
		response := map[string]string{"session_id": sessionID, "accepted_as": acceptedAs}
		if action != "" {
			response["action"] = action
			response["status"] = status
		}
		if runID != "" {
			response["run_id"] = runID
		}
		record.Response, err = json.Marshal(response)
	} else if errors.Is(err, sql.ErrNoRows) {
		err = nil
	}
	if err != nil || record.State != "unknown" {
		return record, err
	}
	// An ended target cannot receive more input, but its end does not prove
	// whether an unacknowledged input was consumed. Keep the identity reserved.
	err = s.db.QueryRowContext(ctx, `SELECT COALESCE(json_extract(payload_json, '$.run_id'), '')
 FROM events WHERE session_id = ? AND type = 'user.message.steer.submitted'
 AND json_extract(payload_json, '$.client_submission_id') = ? ORDER BY seq DESC LIMIT 1`, sessionID, clientID).Scan(&record.TargetRunID)
	if errors.Is(err, sql.ErrNoRows) {
		return record, nil
	}
	if err != nil || record.TargetRunID == "" {
		return record, err
	}
	err = s.db.QueryRowContext(ctx, `SELECT
 EXISTS(SELECT 1 FROM events WHERE session_id = ? AND json_extract(payload_json, '$.run_id') = ?
 AND (type IN ('agent.run.completed', 'agent.run.failed', 'agent.run.cancelled')
 OR (type = 'session.status.updated' AND json_extract(payload_json, '$.status') IN ('idle', 'failed'))))
 OR EXISTS(SELECT 1 FROM sessions WHERE id = ? AND status != 'running')`, sessionID, record.TargetRunID, sessionID).Scan(&record.RunEnded)
	return record, err
}
