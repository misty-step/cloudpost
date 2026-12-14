-- Append-only receipts. An unavailable source never replaces a confirmed number.
CREATE TABLE IF NOT EXISTS research_snapshots (
  run_id INTEGER PRIMARY KEY,
  day TEXT NOT NULL,
  snapshot_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS research_snapshots_day ON research_snapshots(day DESC, run_id DESC);
