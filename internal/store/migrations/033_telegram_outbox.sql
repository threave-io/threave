CREATE TABLE telegram_outbox (
  id INTEGER PRIMARY KEY,
  binding_id TEXT NOT NULL REFERENCES telegram_bindings(binding_id) ON DELETE CASCADE,
  delivery_key TEXT NOT NULL,
  fingerprint BLOB NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('pending','sending','sent','failed','uncertain','legacy_uncertain')),
  attempts INTEGER NOT NULL DEFAULT 0,
  retry_at INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  UNIQUE(binding_id, delivery_key)
);

CREATE INDEX telegram_outbox_binding_state ON telegram_outbox(binding_id, state, id);

CREATE INDEX telegram_outbox_flood_wait ON telegram_outbox(binding_id, retry_at) WHERE retry_at>0;

CREATE TABLE telegram_outbox_chunks (
  delivery_id INTEGER NOT NULL REFERENCES telegram_outbox(id) ON DELETE CASCADE,
  nth INTEGER NOT NULL,
  text TEXT NOT NULL,
  message_id INTEGER,
  delivered_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(delivery_id, nth)
);

-- Archive retires unclaimed sends, including when a worker is offline. A
-- claimed send still needs its confirmation or uncertainty recorded.
CREATE TRIGGER telegram_outbox_archive AFTER UPDATE OF archived_at ON sessions
WHEN OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL
BEGIN
  UPDATE telegram_outbox
  SET archived=1, state=CASE state WHEN 'pending' THEN 'failed' ELSE state END
  WHERE binding_id=(SELECT binding_id FROM telegram_bindings WHERE session_id=NEW.id)
    AND state IN ('pending','sending');

  UPDATE telegram_outbox_chunks SET text=''
  WHERE delivery_id IN (
    SELECT id FROM telegram_outbox
    WHERE binding_id=(SELECT binding_id FROM telegram_bindings WHERE session_id=NEW.id)
      AND archived=1 AND state='failed'
  ) AND text!='';
END;
