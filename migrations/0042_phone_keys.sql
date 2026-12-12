-- Upload links for the iPhone share button (src/phone-app.js). Each person makes one on the Phone app
-- page; the "Add to Family Photos" Shortcut sends shared photos to it with no password. Only a hash of
-- the secret part of the link is kept, so the table can't be used to rebuild anyone's link.
CREATE TABLE phone_keys (
  id TEXT PRIMARY KEY,
  key_hash TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,                 -- who uploads with it: saved as the photo's sender
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  last_used_at TEXT,
  last_batch TEXT,                    -- photos shared within half an hour of each other land in one Review batch
  uploads INTEGER NOT NULL DEFAULT 0,
  stopped_at TEXT                     -- turned off on the Phone app page: the link stops working
);
