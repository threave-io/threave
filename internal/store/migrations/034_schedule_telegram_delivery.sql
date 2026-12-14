ALTER TABLE session_schedules ADD COLUMN telegram_delivery TEXT NOT NULL DEFAULT 'explicit'
  CHECK (telegram_delivery IN ('explicit', 'silent', 'final', 'full'));

ALTER TABLE schedule_occurrences ADD COLUMN telegram_delivery TEXT NOT NULL DEFAULT 'explicit'
  CHECK (telegram_delivery IN ('explicit', 'silent', 'final', 'full'));

-- Keep the historical target even after the binding is deleted.
ALTER TABLE schedule_occurrences ADD COLUMN telegram_schedule_binding TEXT NOT NULL DEFAULT '';

CREATE INDEX idx_schedule_occurrences_run ON schedule_occurrences(session_id, run_id)
  WHERE run_id <> '';

CREATE INDEX idx_events_schedule_run ON events(session_id, json_extract(payload_json, '$.run_id'))
  WHERE type IN ('user.message.completed', 'session.action.completed')
    AND json_extract(payload_json, '$.run_trigger') = 'schedule';
