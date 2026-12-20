-- Phase 3: account presets, refresh token expiry tracking, draft timezones, and audit log index.
ALTER TABLE accounts ADD COLUMN preset TEXT NOT NULL DEFAULT '{}';
ALTER TABLE accounts ADD COLUMN refresh_expires_at INTEGER;
ALTER TABLE drafts ADD COLUMN timezone TEXT;
CREATE INDEX IF NOT EXISTS idx_audit_log_at ON audit_log (at DESC);
