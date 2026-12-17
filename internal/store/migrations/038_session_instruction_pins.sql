CREATE TABLE session_instruction_pins (
  session_id TEXT NOT NULL,
  message_seq INTEGER NOT NULL,
  pin_seq INTEGER NOT NULL CHECK (pin_seq > message_seq),
  PRIMARY KEY (session_id, message_seq),
  FOREIGN KEY (session_id, message_seq) REFERENCES events(session_id, seq) ON DELETE CASCADE,
  FOREIGN KEY (session_id, pin_seq) REFERENCES events(session_id, seq) ON DELETE CASCADE
);

CREATE INDEX idx_session_instruction_pins_order ON session_instruction_pins(session_id, pin_seq);
