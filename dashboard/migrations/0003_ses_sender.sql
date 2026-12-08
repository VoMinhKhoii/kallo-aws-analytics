-- SQLite cannot change a CHECK in place, so the table is rebuilt to allow
-- Amazon SES ('ses') as a sender. Nothing else about it changes.
CREATE TABLE email_campaigns_next (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sending', 'sent', 'canceled')),
  content TEXT NOT NULL,
  audience TEXT NOT NULL,
  provider TEXT CHECK (provider IS NULL OR provider IN ('ses', 'resend', 'cloudflare')),
  sender TEXT,
  total INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT,
  paused INTEGER NOT NULL DEFAULT 0
);
INSERT INTO email_campaigns_next (id, name, status, content, audience, provider, sender, total, created_at, updated_at, started_at, finished_at, paused)
  SELECT id, name, status, content, audience, provider, sender, total, created_at, updated_at, started_at, finished_at, paused FROM email_campaigns;
DROP TABLE email_campaigns;
ALTER TABLE email_campaigns_next RENAME TO email_campaigns;
CREATE INDEX email_campaigns_updated ON email_campaigns (updated_at);
