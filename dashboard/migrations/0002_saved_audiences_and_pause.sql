-- Audiences the founder writes as SQL and keeps for later.
CREATE TABLE email_audiences (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  sql TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 1 while a started campaign waits for the founder to send the next batch, so
-- opening the page does not send the rest on its own.
ALTER TABLE email_campaigns ADD COLUMN paused INTEGER NOT NULL DEFAULT 0;
