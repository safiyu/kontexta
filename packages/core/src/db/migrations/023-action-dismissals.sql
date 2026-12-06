-- 023-action-dismissals.sql
-- Persisted dismissals for harvested action items and open questions so users
-- can silence false positives or intentionally deferred lines without editing source notes.

CREATE TABLE IF NOT EXISTS action_dismissals (
  item_key TEXT PRIMARY KEY,
  reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
