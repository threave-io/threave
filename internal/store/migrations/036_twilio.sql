CREATE TABLE twilio_bindings (
  id TEXT PRIMARY KEY,
  parent_session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  identity TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('connected','paused','disconnected')),
  UNIQUE(parent_session_id, name, identity)
);

CREATE UNIQUE INDEX twilio_active_alias ON twilio_bindings(name) WHERE state!='disconnected';
CREATE UNIQUE INDEX twilio_active_parent ON twilio_bindings(parent_session_id) WHERE state!='disconnected';

CREATE TABLE twilio_conversations (
  binding_id TEXT NOT NULL REFERENCES twilio_bindings(id) ON DELETE CASCADE,
  sid TEXT NOT NULL,
  child_session_id TEXT UNIQUE REFERENCES sessions(id) ON DELETE SET NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  PRIMARY KEY(binding_id,sid)
);

CREATE UNIQUE INDEX twilio_active_conversation ON twilio_conversations(sid) WHERE active=1;

CREATE TABLE twilio_inbox (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  binding_id TEXT NOT NULL,
  conversation_sid TEXT NOT NULL,
  message_sid TEXT NOT NULL,
  body TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('received','queued','done','discarded','failed')),
  queue_id TEXT UNIQUE REFERENCES queued_messages(id),
  received_at INTEGER NOT NULL,
  error TEXT NOT NULL DEFAULT '',
  UNIQUE(conversation_sid,message_sid),
  FOREIGN KEY(binding_id,conversation_sid) REFERENCES twilio_conversations(binding_id,sid) ON DELETE CASCADE
);

CREATE INDEX twilio_inbox_binding ON twilio_inbox(binding_id,conversation_sid,seq);
CREATE INDEX twilio_inbox_work ON twilio_inbox(binding_id,conversation_sid,seq) WHERE state IN ('received','queued');

CREATE TABLE twilio_outbox (
  inbox_id TEXT PRIMARY KEY REFERENCES twilio_inbox(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('pending','sending','sent','failed','uncertain','discarded')),
  message_sid TEXT NOT NULL DEFAULT '',
  completed_at INTEGER,
  error TEXT NOT NULL DEFAULT ''
);

CREATE INDEX twilio_outbox_work ON twilio_outbox(inbox_id) WHERE state='pending';

CREATE INDEX twilio_event_inbound ON events(session_id,json_extract(payload_json,'$.twilio_inbound'))
  WHERE type='user.message.completed' AND json_extract(payload_json,'$.run_trigger')='twilio';
CREATE INDEX twilio_event_terminal ON events(session_id,json_extract(payload_json,'$.run_id'),seq)
  WHERE type IN ('agent.run.completed','agent.run.failed','agent.run.cancelled');

CREATE VIEW twilio_conversation_state AS
SELECT c.binding_id, c.sid, c.child_session_id, b.parent_session_id, b.name, b.identity,
       child.status AS child_status,
       CASE WHEN c.active=0 OR b.state='disconnected' THEN 'disconnected'
            WHEN parent.archived_at IS NOT NULL THEN 'archived'
            WHEN child.id IS NOT NULL AND
              (child.archived_at IS NOT NULL OR child.parent_session_id IS NOT b.parent_session_id)
              THEN 'archived'
            ELSE b.state END AS state
FROM twilio_conversations c
JOIN twilio_bindings b ON b.id=c.binding_id
JOIN sessions parent ON parent.id=b.parent_session_id
LEFT JOIN sessions child ON child.id=c.child_session_id;

-- A disconnect or archive retires work that hasn't been claimed. A send already
-- handed to Twilio still needs its receipt or uncertainty recorded.
CREATE TRIGGER twilio_disconnect AFTER UPDATE OF state ON twilio_bindings
WHEN OLD.state!='disconnected' AND NEW.state='disconnected'
BEGIN
  UPDATE twilio_conversations SET active=0 WHERE binding_id=NEW.id;
  UPDATE queued_messages SET status='removed', updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE status='pending' AND id IN (SELECT queue_id FROM twilio_inbox WHERE binding_id=NEW.id);
  UPDATE twilio_inbox SET state='discarded', body=''
    WHERE binding_id=NEW.id AND state IN ('received','queued');
  UPDATE twilio_outbox SET state='discarded', body=''
    WHERE state='pending' AND inbox_id IN (SELECT id FROM twilio_inbox WHERE binding_id=NEW.id);
END;

CREATE TRIGGER twilio_archive_or_move AFTER UPDATE OF archived_at,parent_session_id ON sessions
WHEN (OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL) OR OLD.parent_session_id IS NOT NEW.parent_session_id
BEGIN
  UPDATE twilio_bindings SET state='paused'
    WHERE parent_session_id=NEW.id AND state='connected' AND NEW.archived_at IS NOT NULL;
  UPDATE queued_messages SET status='removed', updated_at=NEW.updated_at
    WHERE status='pending' AND id IN (
      SELECT i.queue_id FROM twilio_inbox i JOIN twilio_conversation_state c
        ON c.binding_id=i.binding_id AND c.sid=i.conversation_sid
      WHERE c.state='archived' AND (c.parent_session_id=NEW.id OR c.child_session_id=NEW.id)
    );
  UPDATE twilio_inbox SET state='discarded', body=''
    WHERE state IN ('received','queued') AND (binding_id,conversation_sid) IN (
      SELECT c.binding_id,c.sid FROM twilio_conversation_state c
      WHERE c.state='archived' AND (c.parent_session_id=NEW.id OR c.child_session_id=NEW.id)
    );
  UPDATE twilio_outbox SET state='discarded', body=''
    WHERE state='pending' AND inbox_id IN (
      SELECT i.id FROM twilio_inbox i JOIN twilio_conversation_state c
        ON c.binding_id=i.binding_id AND c.sid=i.conversation_sid
      WHERE c.state='archived' AND (c.parent_session_id=NEW.id OR c.child_session_id=NEW.id)
    );
END;
