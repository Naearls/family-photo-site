-- Quotes & stories (src/quotes.js): funny things the kids said, words they said their own way, and
-- stories, each with who said it and when, so the page can show how old they were.
--   kind     'quote' (something they said, or a word they say their own way) or 'story'
--   body     what they said, or the story
--   note     for a quote: what was going on (or what their word means); for a story: a short title
--   said_on  YYYY-MM-DD; with precision 'month' or 'year' only that much of it is known
CREATE TABLE quotes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL DEFAULT 'quote' CHECK (kind IN ('quote', 'story')),
  body TEXT NOT NULL,
  note TEXT,
  said_on TEXT NOT NULL,
  precision TEXT NOT NULL DEFAULT 'day' CHECK (precision IN ('day', 'month', 'year')),
  added_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  deleted_at TEXT -- deleted, kept a day so Undo brings it back with its recordings
);
CREATE INDEX quotes_said ON quotes(said_on DESC, id DESC);

-- Who said it (or who the story is about): one or more people.
CREATE TABLE quote_people (
  quote_id INTEGER NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
  person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  PRIMARY KEY (quote_id, person_id)
);
CREATE INDEX quote_people_person ON quote_people(person_id);

-- Photos, videos and PDFs attached to one, in the order they were added. They're items on the site, so an
-- attached item that goes to the Trash drops out of view and comes back if it's restored.
CREATE TABLE quote_items (
  quote_id INTEGER NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
  photo_id TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (quote_id, photo_id)
);
CREATE INDEX quote_items_photo ON quote_items(photo_id);

-- Voice recordings on a quote or story (like the voice stories on photos, src/stories.js), in R2 at
-- stories/quotes/<quote id>/<uuid>.<ext>. Copied to Dropbox next to the photo stories.
CREATE TABLE quote_recordings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  quote_id INTEGER NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  content_type TEXT NOT NULL,
  seconds REAL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  backed_up_at TEXT
);
CREATE INDEX quote_recordings_quote ON quote_recordings(quote_id, created_at);
CREATE INDEX quote_recordings_backup ON quote_recordings(backed_up_at);
