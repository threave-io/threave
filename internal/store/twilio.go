package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
)

type TwilioBinding struct {
	ID, Name, Identity, State string
}

type TwilioStatus struct {
	TwilioBinding
	Conversations, Pending, Failed, Uncertain int
	LastReceived, LastSent                    int64
	Error                                     string
}

func (s *Store) TwilioBindingByName(ctx context.Context, name string) (TwilioBinding, error) {
	var binding TwilioBinding
	err := s.db.QueryRowContext(ctx, `
		SELECT id,name,identity,state FROM twilio_bindings WHERE name=? AND state!='disconnected'`, name).
		Scan(&binding.ID, &binding.Name, &binding.Identity, &binding.State)
	if errors.Is(err, sql.ErrNoRows) {
		return TwilioBinding{}, ErrNotFound
	}
	return binding, err
}

func (s *Store) TwilioStatus(ctx context.Context, parentID string) (TwilioStatus, error) {
	var status TwilioStatus
	err := s.db.QueryRowContext(ctx, `
		SELECT b.id,b.name,b.identity,b.state,
			(SELECT COUNT(*) FROM twilio_conversations WHERE binding_id=b.id AND (group_key IS NULL OR group_key!='')),
			(SELECT COUNT(*) FROM twilio_inbox WHERE binding_id=b.id AND state IN ('received','queued')) +
				(SELECT COUNT(*) FROM twilio_outbox o JOIN twilio_inbox i ON i.id=o.inbox_id
				 WHERE i.binding_id=b.id AND o.state IN ('pending','sending')),
			(SELECT COUNT(*) FROM twilio_inbox WHERE binding_id=b.id AND state='failed') +
				(SELECT COUNT(*) FROM twilio_outbox o JOIN twilio_inbox i ON i.id=o.inbox_id
				 WHERE i.binding_id=b.id AND o.state='failed'),
			(SELECT COUNT(*) FROM twilio_outbox o JOIN twilio_inbox i ON i.id=o.inbox_id
			 WHERE i.binding_id=b.id AND o.state='uncertain'),
			COALESCE((SELECT MAX(received_at) FROM twilio_inbox WHERE binding_id=b.id),0),
			COALESCE((SELECT MAX(o.completed_at) FROM twilio_outbox o JOIN twilio_inbox i ON i.id=o.inbox_id
			 WHERE i.binding_id=b.id AND o.state='sent'),0),
			COALESCE((SELECT COALESCE(NULLIF(o.error,''),i.error) FROM twilio_inbox i
			 LEFT JOIN twilio_outbox o ON i.id=o.inbox_id
			 WHERE i.binding_id=b.id AND (i.error!='' OR o.error!='') ORDER BY i.seq DESC LIMIT 1),'')
		FROM twilio_bindings b WHERE b.parent_session_id=? AND b.state!='disconnected'`, parentID).
		Scan(&status.ID, &status.Name, &status.Identity, &status.State, &status.Conversations, &status.Pending, &status.Failed,
			&status.Uncertain, &status.LastReceived, &status.LastSent, &status.Error)
	if errors.Is(err, sql.ErrNoRows) {
		status.State = "disconnected"
		return status, nil
	}
	return status, err
}

func (s *Store) ConnectTwilio(ctx context.Context, parentID, name, identity string, conversations []string, maxDepth int) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer rollback(tx)

	if err := checkTwilioParent(ctx, tx, parentID, maxDepth); err != nil {
		return err
	}
	var conflict bool
	if err := tx.QueryRowContext(ctx, `SELECT EXISTS(
		SELECT 1 FROM twilio_bindings WHERE (parent_session_id=? OR name=?) AND state!='disconnected')`,
		parentID, name).Scan(&conflict); err != nil {
		return err
	}
	if conflict {
		return fmt.Errorf("%w: disconnect the existing Twilio binding first", ErrInvalidArgument)
	}
	for _, conversation := range conversations {
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(
			SELECT 1 FROM twilio_conversations WHERE sid=? AND active=1 AND (group_key IS NULL OR group_key!=''))`, conversation).Scan(&conflict); err != nil {
			return err
		}
		if conflict {
			return fmt.Errorf("%w: a Twilio conversation is already connected", ErrInvalidArgument)
		}
	}

	id, err := newPrefixedUUID("twilio_")
	if err != nil {
		return err
	}
	if err := tx.QueryRowContext(ctx, `
		INSERT INTO twilio_bindings(id,parent_session_id,name,identity,state) VALUES(?,?,?,?,'connected')
		ON CONFLICT(parent_session_id,name,identity) DO UPDATE SET state='connected' RETURNING id`,
		id, parentID, name, identity).Scan(&id); err != nil {
		return err
	}
	for _, conversation := range conversations {
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO twilio_conversations(binding_id,sid) VALUES(?,?)
			ON CONFLICT(binding_id,sid) DO UPDATE SET active=1`, id, conversation); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// Channel children are configured by the operator. The parent agent's
// delegation policy applies to calls to the agent delegation API.
func checkTwilioParent(ctx context.Context, tx *sql.Tx, parentID string, maxDepth int) error {
	var archived bool
	var depth int
	err := tx.QueryRowContext(ctx, `SELECT archived_at IS NOT NULL,lineage_depth FROM sessions WHERE id=?`, parentID).
		Scan(&archived, &depth)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if archived {
		return fmt.Errorf("%w: the parent session is archived", ErrInvalidArgument)
	}
	if maxDepth > 0 && depth >= maxDepth {
		return fmt.Errorf("%w: maximum child depth %d exceeded", ErrInvalidArgument, maxDepth)
	}
	return nil
}

func (s *Store) SetTwilioBindingState(ctx context.Context, bindingID, state string, maxDepth int) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer rollback(tx)
	if state == "connected" {
		var parentID string
		err := tx.QueryRowContext(ctx, `SELECT parent_session_id FROM twilio_bindings
			WHERE id=? AND state!='disconnected'`, bindingID).Scan(&parentID)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		if err := checkTwilioParent(ctx, tx, parentID, maxDepth); err != nil {
			return err
		}
	}
	if _, err := tx.ExecContext(ctx, `UPDATE twilio_bindings SET state=? WHERE id=? AND state!='disconnected'`,
		state, bindingID); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Store) SaveTwilioInbound(ctx context.Context, bindingID, identity, conversationSID, messageSID, body, sender, participant string) error {
	id, err := newPrefixedUUID("sms_")
	if err != nil {
		return err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer rollback(tx)
	if participant != "" {
		// Only reserve the SID after REST confirms a group. Unlisted direct
		// conversations must not block another channel from connecting them.
		_, err = tx.ExecContext(ctx, `INSERT INTO twilio_conversations(binding_id,sid,group_key)
			SELECT id,?,'' FROM twilio_bindings WHERE id=? AND identity=? AND state!='disconnected'
			AND NOT EXISTS (SELECT 1 FROM twilio_conversations WHERE sid=? AND active=1 AND binding_id!=? AND (group_key IS NULL OR group_key!=''))
			ON CONFLICT(binding_id,sid) DO UPDATE SET active=1 WHERE group_key IS NOT NULL`, conversationSID, bindingID, identity, conversationSID, bindingID)
		if err != nil {
			return err
		}
	} else {
		sender = ""
	}
	_, err = tx.ExecContext(ctx, `
		INSERT INTO twilio_inbox(id,binding_id,conversation_sid,message_sid,body,state,received_at,group_sender,participant_sid)
		SELECT ?,binding_id,sid,?,CASE WHEN state='connected' THEN ? ELSE '' END,
			CASE WHEN state='connected' THEN 'received' ELSE 'discarded' END,?,?,?
		FROM twilio_conversation_state WHERE binding_id=? AND sid=? AND identity=?
		ON CONFLICT(conversation_sid,message_sid) DO NOTHING`,
		id, messageSID, body, s.now().Unix(), sender, participant, bindingID, conversationSID, identity)
	if err != nil {
		return err
	}
	return tx.Commit()
}
