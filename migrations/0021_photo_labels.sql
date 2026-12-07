-- "Spotted" labels: things a family member's browser saw in a photo (a dog, a cake, the beach, words on a
-- sign), so search finds photos nobody tagged. 0020 is held by the share-only-files branch.
CREATE TABLE photo_labels (
  photo_id TEXT NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'thing',   -- 'thing' (seen) or 'text' (words read in the photo)
  score REAL,
  hidden INTEGER NOT NULL DEFAULT 0,    -- someone took it off (or made it a real tag); a new scan won't bring it back
  PRIMARY KEY (photo_id, label)
);
CREATE INDEX photo_labels_label ON photo_labels(label, photo_id);

-- Which version of the scanning rules looked at the photo (public/labels.js LABELS_VERSION); NULL = not yet.
ALTER TABLE photos ADD COLUMN labels_version INTEGER;
