-- Initial schema.
-- IDs are application-generated UUIDs (TEXT) so multi-table writes can run in a
-- single atomic D1 batch with known child IDs.
-- Timestamps are ISO-8601 UTC strings.

CREATE TABLE workouts (
  id TEXT PRIMARY KEY,
  workout_date TEXT NOT NULL,
  workout_type TEXT NOT NULL,
  notes TEXT,
  source TEXT NOT NULL DEFAULT 'api' CHECK (source IN ('api', 'telegram')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_workouts_workout_date ON workouts (workout_date);
CREATE INDEX idx_workouts_workout_type ON workouts (workout_type);

CREATE TABLE exercises (
  id TEXT PRIMARY KEY,
  canonical_name TEXT NOT NULL,
  muscle_group TEXT,
  equipment TEXT,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX idx_exercises_canonical_name ON exercises (canonical_name COLLATE NOCASE);

CREATE TABLE workout_exercises (
  id TEXT PRIMARY KEY,
  workout_id TEXT NOT NULL REFERENCES workouts (id) ON DELETE CASCADE,
  exercise_id TEXT NOT NULL REFERENCES exercises (id) ON DELETE RESTRICT,
  position INTEGER NOT NULL CHECK (position >= 0),
  UNIQUE (workout_id, position)
);

CREATE INDEX idx_workout_exercises_workout_id ON workout_exercises (workout_id);
CREATE INDEX idx_workout_exercises_exercise_id ON workout_exercises (exercise_id);

CREATE TABLE workout_sets (
  id TEXT PRIMARY KEY,
  workout_exercise_id TEXT NOT NULL REFERENCES workout_exercises (id) ON DELETE CASCADE,
  set_number INTEGER NOT NULL CHECK (set_number > 0),
  reps INTEGER CHECK (reps IS NULL OR reps >= 0),
  weight REAL CHECK (weight IS NULL OR weight >= 0),
  weight_unit TEXT CHECK (weight_unit IN ('kg', 'lb')),
  notes TEXT,
  UNIQUE (workout_exercise_id, set_number)
);

CREATE INDEX idx_workout_sets_workout_exercise_id ON workout_sets (workout_exercise_id);

CREATE TABLE inbox_messages (
  id TEXT PRIMARY KEY,
  telegram_update_id INTEGER NOT NULL UNIQUE,
  message_id INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('processing', 'processed', 'failed')),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX idx_inbox_messages_expires_at ON inbox_messages (expires_at);
