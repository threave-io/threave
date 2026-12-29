package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
)

type TwilioWork struct {
	GroupSender, ParticipantSID, GroupKey        string
	ID, Name, Identity, ConversationSID, ChildID string
	QueueID, QueueStatus                         string
}

const twilioFirstInbound = `NOT EXISTS (SELECT 1 FROM twilio_inbox older
	WHERE older.binding_id=i.binding_id AND older.conversation_sid=i.conversation_sid
	AND older.state IN ('received','queued') AND older.seq<i.seq)`

func (s *Store) TwilioInboundWork(ctx context.Context) ([]TwilioWork, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT i.id,c.name,c.identity,c.sid,i.group_sender,i.participant_sid,i.group_key,COALESCE(c.child_session_id,''),
		       COALESCE(q.id,''),CASE
		         WHEN q.status='pending' AND EXISTS (
		           SELECT 1 FROM events e WHERE e.session_id=q.session_id AND `+twilioUserEvent+`=i.id
		         ) THEN 'sent' ELSE COALESCE(q.status,'') END
		FROM twilio_inbox i INDEXED BY twilio_inbox_work JOIN twilio_conversation_state c
		  ON c.binding_id=i.binding_id AND c.sid=i.conversation_sid
		LEFT JOIN queued_messages q ON q.id=i.queue_id
		WHERE i.state IN ('received','queued') AND c.state='connected'
		AND (c.child_status IS NOT 'running' OR (q.status='sent' AND EXISTS (
			SELECT 1 FROM events e JOIN events terminal ON terminal.session_id=e.session_id
			  AND terminal.type IN ('agent.run.completed','agent.run.failed','agent.run.cancelled')
			  AND terminal.seq>e.seq AND json_extract(terminal.payload_json,'$.run_id')=json_extract(e.payload_json,'$.run_id')
			WHERE e.session_id=c.child_session_id AND `+twilioUserEvent+`=i.id
		)))
		AND `+twilioFirstInbound+`
		ORDER BY i.seq`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var work []TwilioWork
	for rows.Next() {
		var item TwilioWork
		if err := rows.Scan(&item.ID, &item.Name, &item.Identity, &item.ConversationSID, &item.GroupSender, &item.ParticipantSID, &item.GroupKey,
			&item.ChildID, &item.QueueID, &item.QueueStatus); err != nil {
			return nil, err
		}
		work = append(work, item)
	}
	return work, rows.Err()
}

func (s *Store) QueueTwilioInbound(ctx context.Context, id, identity, title, groupKey string, maxDepth int) (QueuedMessage, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return QueuedMessage{}, err
	}
	defer rollback(tx)
	var bindingID, conversationSID, parentID, childID, body string
	err = tx.QueryRowContext(ctx, `
		SELECT i.binding_id,i.conversation_sid,c.parent_session_id,COALESCE(c.child_session_id,''),i.body
		FROM twilio_inbox i JOIN twilio_conversation_state c ON c.binding_id=i.binding_id AND c.sid=i.conversation_sid
		WHERE i.id=? AND i.state='received' AND c.state='connected' AND c.identity=?
		AND c.child_status IS NOT 'running' AND `+twilioFirstInbound, id, identity).
		Scan(&bindingID, &conversationSID, &parentID, &childID, &body)
	if errors.Is(err, sql.ErrNoRows) {
		return QueuedMessage{}, ErrNotFound
	}
	if err != nil {
		return QueuedMessage{}, err
	}

	now := s.now()
	if groupKey != "" {
		var previous, sender string
		if err := tx.QueryRowContext(ctx, `SELECT c.group_key,i.group_sender FROM twilio_conversations c JOIN twilio_inbox i ON i.binding_id=c.binding_id AND i.conversation_sid=c.sid WHERE i.id=?`, id).Scan(&previous, &sender); err != nil {
			return QueuedMessage{}, err
		}
		if previous != groupKey {
			// Never continue an earlier audience's thread after membership changes.
			childID = ""
			result, err := tx.ExecContext(ctx, `UPDATE twilio_conversations SET group_key=?,child_session_id=NULL
                WHERE binding_id=? AND sid=? AND NOT EXISTS (
                    SELECT 1 FROM twilio_conversations
                    WHERE sid=? AND binding_id!=? AND active=1 AND (group_key IS NULL OR group_key!=''))`, groupKey, bindingID, conversationSID, conversationSID, bindingID)
			if err != nil {
				return QueuedMessage{}, err
			}
			if n, _ := result.RowsAffected(); n != 1 {
				return QueuedMessage{}, ErrInvalidArgument
			}
		}
		body = "Group SMS from " + sender + ": " + body
	}
	if childID == "" {
		if err := checkTwilioParent(ctx, tx, parentID, maxDepth); err != nil {
			return QueuedMessage{}, err
		}
		childID, err = newPrefixedUUID("sess_")
		if err != nil {
			return QueuedMessage{}, err
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO sessions(id,title,agent_type,status,workspace_path,agent_options_json,created_at,updated_at,
			                     parent_session_id,lineage_depth)
			SELECT ?, ?, agent_type,'idle',workspace_path,agent_options_json,?,?,id,lineage_depth+1
			FROM sessions WHERE id=?`, childID, title, formatTime(now), formatTime(now), parentID); err != nil {
			return QueuedMessage{}, err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE twilio_conversations SET child_session_id=?
			WHERE binding_id=? AND sid=?`, childID, bindingID, conversationSID); err != nil {
			return QueuedMessage{}, err
		}
	}

	queueID, err := newPrefixedUUID("qmsg_")
	if err != nil {
		return QueuedMessage{}, err
	}
	q := QueuedMessage{ID: queueID, SessionID: childID, Content: body, Status: QueuedMessageStatusPending,
		SourceKind: "twilio", SourceID: id, AgentOptions: json.RawMessage("{}"), Skills: json.RawMessage("[]"),
		CreatedAt: now, UpdatedAt: now}
	if err := tx.QueryRowContext(ctx, `
		INSERT INTO queued_messages(id,session_id,seq,status,content,agent_options_json,skills_json,
		                            source_kind,source_id,created_at,updated_at)
		VALUES(?,?,(SELECT COALESCE(MAX(seq),0)+1 FROM queued_messages WHERE session_id=?),
		       'pending',?,'{}','[]','twilio',?,?,?) RETURNING seq`,
		q.ID, q.SessionID, q.SessionID, q.Content, q.SourceID, formatTime(now), formatTime(now)).Scan(&q.Seq); err != nil {
		return QueuedMessage{}, err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE twilio_inbox SET state='queued',queue_id=?,body='',group_key=? WHERE id=?`, q.ID, groupKey, id); err != nil {
		return QueuedMessage{}, err
	}
	return q, tx.Commit()
}

func (s *Store) TwilioQueuedMessage(ctx context.Context, sessionID, queueID string) (QueuedMessage, error) {
	return s.getQueuedMessage(ctx, sessionID, queueID)
}

// ClaimTwilioQueuedMessage is reachable only through the channel worker's
// exact-item dispatch path after the worker checks config identity and Twilio's
// current recipient. The UPDATE rechecks the durable admission conditions.
func (s *Store) ClaimTwilioQueuedMessage(ctx context.Context, sessionID, queueID string) (QueuedMessage, error) {
	return scanQueuedMessage(s.db.QueryRowContext(ctx, `
		UPDATE queued_messages SET status='sending',updated_at=?
		WHERE id=? AND session_id=? AND status='pending' AND source_kind='twilio'
		AND EXISTS (SELECT 1 FROM twilio_inbox i JOIN twilio_conversation_state c
		    ON c.binding_id=i.binding_id AND c.sid=i.conversation_sid
		    WHERE i.id=queued_messages.source_id AND i.queue_id=queued_messages.id AND i.state='queued'
		    AND c.child_session_id=queued_messages.session_id AND c.state='connected' AND c.child_status!='running'
		    AND `+twilioFirstInbound+`)
		AND NOT EXISTS (SELECT 1 FROM events e WHERE e.session_id=queued_messages.session_id
		    AND `+twilioUserEvent+`=queued_messages.source_id)
		RETURNING id,session_id,seq,status,content,agent_options_json,skills_json,source_kind,source_id,voice_duration_seconds,created_at,updated_at`,
		formatTime(s.now()), queueID, sessionID))
}

const twilioUserEvent = `
	e.type='user.message.completed' AND json_extract(e.payload_json,'$.run_trigger')='twilio'
	AND json_extract(e.payload_json,'$.twilio_inbound')`

type TwilioReply struct {
	OK    bool
	Text  string
	Photo []byte
}

func (s *Store) TwilioFinalReply(ctx context.Context, work TwilioWork) (TwilioReply, error) {
	var eventType, eventStatus, run string
	var terminal int64
	var reply TwilioReply
	err := s.db.QueryRowContext(ctx, `
		SELECT terminal.type, terminal.status, json_extract(e.payload_json,'$.run_id'), terminal.seq,
		(SELECT photo FROM twilio_inbox WHERE id=?), COALESCE((
			SELECT json_extract(answer.payload_json,'$.text') FROM events answer
			WHERE answer.session_id=e.session_id AND answer.type='agent.message.completed'
			AND answer.status='completed' AND answer.role='assistant' AND answer.seq>e.seq AND answer.seq<terminal.seq
			AND COALESCE(json_extract(answer.payload_json,'$.phase'),'')!='commentary'
			AND COALESCE(json_extract(answer.payload_json,'$.parent_tool_use_id'),'')=''
			AND json_extract(answer.payload_json,'$.run_id')=json_extract(e.payload_json,'$.run_id')
			ORDER BY answer.seq DESC LIMIT 1
		),'')
		FROM events e JOIN events terminal ON terminal.session_id=e.session_id
		AND terminal.type IN ('agent.run.completed','agent.run.failed','agent.run.cancelled')
		AND terminal.seq>e.seq AND json_extract(terminal.payload_json,'$.run_id')=json_extract(e.payload_json,'$.run_id')
		WHERE e.session_id=? AND `+twilioUserEvent+`=?
		ORDER BY terminal.seq LIMIT 1`, work.ID, work.ChildID, work.ID).Scan(&eventType, &eventStatus, &run, &terminal, &reply.Photo, &reply.Text)
	if errors.Is(err, sql.ErrNoRows) {
		return reply, nil
	}
	reply.OK = err == nil && eventType == "agent.run.completed" && eventStatus == string(EventStatusCompleted)
	if reply.OK && len(reply.Photo) == 0 {
		reply.Photo, err = s.GeneratedPhoto(ctx, work.ChildID, run, terminal)
	}
	return reply, err
}

// FinishTwilioInbound commits the inbound outcome and any final reply together.
func (s *Store) FinishTwilioInbound(ctx context.Context, id, state, reply, reason string) error {
	return s.FinishTwilioMessage(ctx, id, state, reply, reason, nil)
}

func (s *Store) FinishTwilioMessage(ctx context.Context, id, state, reply, reason string, photo []byte) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer rollback(tx)
	result, err := tx.ExecContext(ctx, `UPDATE twilio_inbox SET state=?,body='',error=?
		WHERE id=? AND state IN ('received','queued')
		AND EXISTS (SELECT 1 FROM twilio_conversation_state c WHERE c.binding_id=twilio_inbox.binding_id
		    AND c.sid=twilio_inbox.conversation_sid AND (c.state='connected' OR (c.state='paused' AND ?='failed')))
		`, state, reason, id, state)
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if n > 0 && (reply != "" || len(photo) > 0) {
		if _, err := tx.ExecContext(ctx, `INSERT INTO twilio_outbox(inbox_id,body,state,photo) VALUES(?,?,'pending',?)`, id, reply, photo); err != nil {
			return err
		}
	}
	if _, err := tx.ExecContext(ctx, `UPDATE queued_messages SET updated_at=?, status=CASE
		    WHEN EXISTS(SELECT 1 FROM events e WHERE e.session_id=queued_messages.session_id AND `+twilioUserEvent+`=queued_messages.source_id)
		        THEN 'sent' ELSE 'removed' END
		WHERE status='pending' AND id IN (
		    SELECT queue_id FROM twilio_inbox WHERE id=? AND state IN ('done','discarded','failed')
		)`, formatTime(s.now()), id); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Store) TwilioOutboundWork(ctx context.Context) ([]TwilioWork, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT i.id,c.name,c.identity,c.sid,i.group_sender,i.participant_sid,i.group_key
		FROM twilio_outbox o INDEXED BY twilio_outbox_work JOIN twilio_inbox i ON i.id=o.inbox_id
		JOIN twilio_conversation_state c ON c.binding_id=i.binding_id AND c.sid=i.conversation_sid
		WHERE o.state='pending' AND c.state='connected' ORDER BY i.seq`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var work []TwilioWork
	for rows.Next() {
		var item TwilioWork
		if err := rows.Scan(&item.ID, &item.Name, &item.Identity, &item.ConversationSID, &item.GroupSender, &item.ParticipantSID, &item.GroupKey); err != nil {
			return nil, err
		}
		work = append(work, item)
	}
	return work, rows.Err()
}

func (s *Store) ClaimTwilioReply(ctx context.Context, id, identity string) (TwilioReply, error) {
	var reply TwilioReply
	err := s.db.QueryRowContext(ctx, `UPDATE twilio_outbox SET state='sending'
		WHERE inbox_id=? AND state='pending'
		AND EXISTS (SELECT 1 FROM twilio_inbox i JOIN twilio_conversation_state c
		    ON c.binding_id=i.binding_id AND c.sid=i.conversation_sid
		    WHERE i.id=twilio_outbox.inbox_id AND c.state='connected' AND c.identity=?)
		RETURNING body,photo`, id, identity).Scan(&reply.Text, &reply.Photo)
	if errors.Is(err, sql.ErrNoRows) {
		return reply, ErrNotFound
	}
	return reply, err
}

func (s *Store) FinishTwilioReply(ctx context.Context, id, state, messageSID, reason string) error {
	_, err := s.db.ExecContext(ctx, `UPDATE twilio_outbox SET state=?,body='',message_sid=?,completed_at=?,error=?
		WHERE inbox_id=? AND state='sending'`, state, messageSID, s.now().Unix(), reason, id)
	return err
}

func (s *Store) RecoverTwilio(ctx context.Context) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer rollback(tx)
	if _, err := tx.ExecContext(ctx, `UPDATE twilio_outbox SET state='uncertain',body='',completed_at=?,
		error='Threave restarted before Twilio confirmed the send.' WHERE state='sending'`, s.now().Unix()); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE queued_messages SET updated_at=?, status=CASE
		WHEN EXISTS(SELECT 1 FROM events e WHERE e.session_id=queued_messages.session_id AND `+twilioUserEvent+`=queued_messages.source_id)
		    THEN 'sent'
		WHEN EXISTS (SELECT 1 FROM twilio_inbox WHERE id=queued_messages.source_id AND state='queued')
		    THEN 'pending'
		ELSE 'removed' END
		WHERE status='sending' AND source_kind='twilio'`, formatTime(s.now())); err != nil {
		return err
	}
	return tx.Commit()
}
