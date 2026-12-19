ALTER TABLE telegram_outbox_chunks ADD COLUMN photo BLOB;
ALTER TABLE twilio_inbox ADD COLUMN photo BLOB;
ALTER TABLE twilio_outbox ADD COLUMN photo BLOB;

-- Retain outbound bytes only while a provider can still send them.
CREATE TRIGGER telegram_release_photo AFTER UPDATE OF state ON telegram_outbox
WHEN NEW.state NOT IN ('pending','sending')
BEGIN
  UPDATE telegram_outbox_chunks SET photo=NULL WHERE delivery_id=NEW.id AND photo IS NOT NULL;
END;
CREATE TRIGGER twilio_release_photo AFTER UPDATE OF state ON twilio_outbox
WHEN NEW.state NOT IN ('pending','sending')
BEGIN
  UPDATE twilio_outbox SET photo=NULL WHERE inbox_id=NEW.inbox_id AND photo IS NOT NULL;
END;
CREATE TRIGGER twilio_release_attachment AFTER UPDATE OF state ON twilio_inbox
WHEN NEW.state!='queued' AND NEW.photo IS NOT NULL
BEGIN
  UPDATE twilio_inbox SET photo=NULL WHERE id=NEW.id;
END;
