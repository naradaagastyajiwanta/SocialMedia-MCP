-- Temporary public media (videos/images) uploaded by the owner so platforms can fetch them.
-- `id` is the unguessable public name; the one-time upload token is stored only as a hash.
CREATE TABLE IF NOT EXISTS uploads (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  ext TEXT NOT NULL,
  content_type TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'uploading', 'ready')),
  size INTEGER,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_uploads_expires ON uploads (expires_at);
