DROP TABLE IF EXISTS session_instruction_pins;

CREATE TABLE session_goals (
  session_id TEXT PRIMARY KEY NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  objective TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('saved', 'active', 'paused', 'blocked', 'completed')),
  revision INTEGER NOT NULL CHECK (revision > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT,
  blocked_reason TEXT NOT NULL DEFAULT ''
);

CREATE INDEX idx_session_goals_active ON session_goals(session_id) WHERE status = 'active';
CREATE INDEX idx_events_goal_cleared ON events(session_id, seq) WHERE type = 'session.goal.cleared';
