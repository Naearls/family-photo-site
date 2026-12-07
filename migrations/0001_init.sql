CREATE TABLE photos (
  id TEXT PRIMARY KEY,
  r2_key TEXT NOT NULL,
  thumb_key TEXT,
  content_type TEXT NOT NULL,
  taken_at TEXT NOT NULL,            -- local time the photo was taken, "YYYY-MM-DDTHH:MM:SS"
  taken_at_source TEXT NOT NULL,     -- 'exif' | 'email' | 'received'
  lat REAL,
  lon REAL,
  caption TEXT,
  sender TEXT,
  faces_processed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX photos_taken ON photos(taken_at DESC, id);
CREATE INDEX photos_pending ON photos(faces_processed);

CREATE TABLE tags (
  photo_id TEXT NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  PRIMARY KEY (photo_id, tag)
);
CREATE INDEX tags_tag ON tags(tag);

CREATE TABLE people (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  descriptors TEXT NOT NULL DEFAULT '[]'   -- JSON array of 128-number face descriptors
);

CREATE TABLE photo_people (
  photo_id TEXT NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
  person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  PRIMARY KEY (photo_id, person_id)
);
CREATE INDEX photo_people_person ON photo_people(person_id);

-- Email addresses allowed to send photos in. Mail from anyone else is rejected.
CREATE TABLE senders (
  email TEXT PRIMARY KEY,
  name TEXT
);
