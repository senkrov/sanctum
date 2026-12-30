-- SANCTUM v1.0.0 — Hall of Blood Endless Leaderboard Schema (sanctum-db)
CREATE TABLE IF NOT EXISTS leaderboard (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  waves_cleared INTEGER NOT NULL,
  clear_time_ms INTEGER NOT NULL,
  kills INTEGER NOT NULL,
  party_size INTEGER NOT NULL DEFAULT 1,
  players_json TEXT NOT NULL,
  run_token TEXT UNIQUE,
  input_mode TEXT NOT NULL DEFAULT 'keyboard',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_leaderboard_endless_all
  ON leaderboard (waves_cleared DESC, clear_time_ms ASC, kills DESC, id ASC);

CREATE INDEX IF NOT EXISTS idx_leaderboard_endless_party
  ON leaderboard (party_size, waves_cleared DESC, clear_time_ms ASC, kills DESC, id ASC);
