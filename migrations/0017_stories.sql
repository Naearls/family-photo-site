-- Voice stories: someone records the story behind a photo. The audio file lives in R2 under stories/.
CREATE TABLE photo_stories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  photo_id TEXT NOT NULL,
  name TEXT NOT NULL,              -- who is telling it
  r2_key TEXT NOT NULL,
  content_type TEXT NOT NULL,
  seconds REAL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  backed_up_at TEXT                -- copied to Dropbox (src/backup.js)
);
CREATE INDEX photo_stories_photo ON photo_stories(photo_id, created_at);
CREATE INDEX photo_stories_backup ON photo_stories(backed_up_at);
