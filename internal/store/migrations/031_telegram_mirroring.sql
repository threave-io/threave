CREATE TABLE IF NOT EXISTS telegram_mirroring (
 binding_id TEXT PRIMARY KEY REFERENCES telegram_bindings(binding_id) ON DELETE CASCADE,
 mode TEXT NOT NULL CHECK(mode IN ('off','replies','conversation'))
);
CREATE TABLE IF NOT EXISTS telegram_web_queue (
 queue_id TEXT PRIMARY KEY REFERENCES queued_messages(id) ON DELETE CASCADE,
 binding_id TEXT NOT NULL REFERENCES telegram_bindings(binding_id) ON DELETE CASCADE,
 mode TEXT NOT NULL
);
