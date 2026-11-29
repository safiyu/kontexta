-- 022-hygiene-dismissals.sql
-- Persisted dismissals for knowledge hygiene findings so users can silence
-- intentional overlaps, non-duplicates, or example file paths.

CREATE TABLE IF NOT EXISTS hygiene_dismissals (
  kind TEXT NOT NULL,
  item_key TEXT NOT NULL,
  reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (kind, item_key)
);
