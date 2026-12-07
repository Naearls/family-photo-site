-- Hearts and comments on photos, signed with the name a viewer types once.
CREATE TABLE hearts (
  photo_id TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  PRIMARY KEY (photo_id, name)
);

CREATE TABLE comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  photo_id TEXT NOT NULL,
  name TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX comments_photo ON comments(photo_id, created_at);
CREATE INDEX comments_recent ON comments(created_at DESC);

-- "Suggest a fix": family members propose changes; only the admin applies them.
CREATE TABLE suggestions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  photo_id TEXT NOT NULL,
  name TEXT NOT NULL,
  changes TEXT NOT NULL,          -- JSON: { caption?, takenAt?, addTags?, removeTags?, addPeople?, removePeople? }
  note TEXT,
  status TEXT NOT NULL DEFAULT 'pending',   -- 'pending' | 'approved' | 'declined'
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  decided_at TEXT,
  emailed INTEGER NOT NULL DEFAULT 0       -- included in a daily summary email already
);
CREATE INDEX suggestions_status ON suggestions(status, created_at);
