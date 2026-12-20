-- Phase 4: metric snapshots for cross-platform analytics, deltas, and best posting times.
CREATE TABLE IF NOT EXISTS metric_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id TEXT NOT NULL,
  platform TEXT NOT NULL,
  post_id TEXT NOT NULL,
  draft_id TEXT,
  captured_at INTEGER NOT NULL,
  posted_at INTEGER,
  metrics TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_snapshots_post ON metric_snapshots (account_id, post_id, captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_snapshots_draft ON metric_snapshots (draft_id, captured_at DESC);
