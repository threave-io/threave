-- NULL is a configured direct conversation. An empty key awaits group verification.
ALTER TABLE twilio_conversations ADD COLUMN group_key TEXT;
ALTER TABLE twilio_inbox ADD COLUMN group_sender TEXT NOT NULL DEFAULT '';
ALTER TABLE twilio_inbox ADD COLUMN participant_sid TEXT NOT NULL DEFAULT '';
ALTER TABLE twilio_inbox ADD COLUMN group_key TEXT NOT NULL DEFAULT '';
DROP INDEX twilio_active_conversation;
CREATE UNIQUE INDEX twilio_active_conversation ON twilio_conversations(sid)
  WHERE active=1 AND (group_key IS NULL OR group_key!='');
