ALTER TABLE inbox_messages ADD COLUMN chat_id INTEGER;
ALTER TABLE inbox_messages ADD COLUMN bot_message_id INTEGER;
ALTER TABLE inbox_messages ADD COLUMN workout_id TEXT REFERENCES workouts (id) ON DELETE SET NULL;

CREATE INDEX idx_inbox_messages_chat_bot_msg ON inbox_messages (chat_id, bot_message_id);
CREATE INDEX idx_inbox_messages_chat_msg ON inbox_messages (chat_id, message_id);

CREATE TABLE telegram_sessions (
  chat_id INTEGER PRIMARY KEY,
  last_workout_id TEXT REFERENCES workouts (id) ON DELETE SET NULL,
  pending_clarification_text TEXT,
  pending_clarification_date TEXT,
  pending_target_workout_id TEXT REFERENCES workouts (id) ON DELETE SET NULL,
  updated_at TEXT NOT NULL
);
