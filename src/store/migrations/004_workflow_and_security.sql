-- Phase 2: per-platform draft overrides, OAuth 2.1 PKCE verifiers, and server-enforced confirmation tokens.
ALTER TABLE drafts ADD COLUMN overrides TEXT NOT NULL DEFAULT '{}';
ALTER TABLE oauth_states ADD COLUMN code_verifier TEXT;

CREATE TABLE IF NOT EXISTS confirmation_tokens (
  token TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_confirmation_tokens_expires ON confirmation_tokens (expires_at);
