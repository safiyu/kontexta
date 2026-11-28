-- 021-retrieval-chunks.sql
-- Heading-aware document chunks and local float32 embeddings for hybrid search
-- and knowledge hygiene (near-duplicate / dictionary-overlap detection).

CREATE TABLE IF NOT EXISTS file_chunks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_id INTEGER NOT NULL,
  chunk_index INTEGER NOT NULL,
  heading TEXT NOT NULL DEFAULT '',
  heading_path TEXT NOT NULL DEFAULT '',
  line_start INTEGER NOT NULL DEFAULT 1,
  line_end INTEGER NOT NULL DEFAULT 1,
  content TEXT NOT NULL,
  est_tokens INTEGER NOT NULL DEFAULT 0,
  content_hash TEXT NOT NULL,
  embedding BLOB,
  embedding_model TEXT,
  embedding_dim INTEGER,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE CASCADE,
  UNIQUE(file_id, chunk_index)
);

CREATE INDEX IF NOT EXISTS idx_file_chunks_file_id ON file_chunks(file_id);
CREATE INDEX IF NOT EXISTS idx_file_chunks_hash ON file_chunks(content_hash);
CREATE INDEX IF NOT EXISTS idx_file_chunks_model ON file_chunks(embedding_model);
