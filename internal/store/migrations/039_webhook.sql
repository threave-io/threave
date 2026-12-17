CREATE TABLE webhook_bindings (
  session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
  token TEXT UNIQUE NOT NULL
);
