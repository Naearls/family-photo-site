-- Spotting the same picture sent as different files (an original and a copy re-saved by a phone,
-- WhatsApp, Facebook...). See src/near-dupes.js.
ALTER TABLE photos ADD COLUMN fp TEXT;          -- picture fingerprint (32 hex), 'flat' = too plain to compare
ALTER TABLE photos ADD COLUMN width INTEGER;    -- pixel size of the stored file, read when it is compared
ALTER TABLE photos ADD COLUMN height INTEGER;
ALTER TABLE photos ADD COLUMN bytes INTEGER;    -- file size in bytes, read at the same time
CREATE INDEX photos_fp ON photos(fp);

-- File fingerprints (SHA-256) of copies merged into another photo, so sending that file again is
-- recognized as a duplicate of the photo it was merged into.
CREATE TABLE photo_hashes (
  hash TEXT PRIMARY KEY,
  photo_id TEXT NOT NULL
);
CREATE INDEX photo_hashes_photo ON photo_hashes(photo_id);

-- Every merge, with what the merged-away copy looked like, so the admin can split a wrong one.
-- The merged-away copy's files stay in storage.
CREATE TABLE photo_merges (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kept_id TEXT NOT NULL,
  dropped_id TEXT NOT NULL,
  snapshot TEXT NOT NULL,          -- JSON: { photo: {...row}, tags: [...], personIds: [...] }
  distance INTEGER NOT NULL,       -- how many fingerprint bits differed
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  split_at TEXT
);
CREATE INDEX photo_merges_kept ON photo_merges(kept_id);

-- Pairs the admin said are different photos; never merged again.
CREATE TABLE not_duplicates (
  a TEXT NOT NULL,
  b TEXT NOT NULL,
  PRIMARY KEY (a, b)
);
