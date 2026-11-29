CREATE TABLE IF NOT EXISTS workouts (
  workout_date TEXT PRIMARY KEY,
  workout_id TEXT NOT NULL UNIQUE,
  finished_at TEXT NOT NULL,
  payload TEXT NOT NULL
);
