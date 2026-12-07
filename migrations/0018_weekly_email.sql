-- The weekly "new photos" email (src/weekly.js): who gets it, and how the last one went.
CREATE TABLE weekly_subscribers (
  email TEXT PRIMARY KEY,
  name TEXT,
  token TEXT NOT NULL UNIQUE,          -- for the one-tap unsubscribe link
  added_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  last_sent_at TEXT,
  last_error TEXT
);
