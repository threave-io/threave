CREATE TABLE IF NOT EXISTS telegram_bindings (
  session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  binding_id TEXT UNIQUE NOT NULL,
  bot_id INTEGER UNIQUE NOT NULL,
  config TEXT NOT NULL,
  next_update INTEGER NOT NULL DEFAULT 0,
  cursor INTEGER NOT NULL DEFAULT 0,
  run_id TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS telegram_deliveries (
  binding_id TEXT NOT NULL,
  delivery_key TEXT NOT NULL,
  message_id INTEGER,
  PRIMARY KEY(binding_id, delivery_key)
);
