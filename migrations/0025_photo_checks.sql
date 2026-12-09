-- New photos checked in the background (public/photo-helper.js): a browser with the site open makes the
-- thumbnail and the JPEG copy of an iPhone photo, finds faces and pets, and saves what it found here, so
-- the Review page can show the results straight away instead of doing the work itself.
-- A row starts as 'claimed' while one browser works on it; a claim older than a few minutes can be taken
-- over by another browser (the first one probably closed), up to a few tries.
CREATE TABLE photo_checks (
  photo_id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'claimed',  -- 'claimed' while being worked on, 'done' once saved
  claimed_at TEXT,
  tries INTEGER NOT NULL DEFAULT 0,
  width INTEGER,                           -- size of the image the face boxes were measured on
  height INTEGER,
  tags TEXT,                               -- JSON list of suggested tags
  checked_at TEXT
);
