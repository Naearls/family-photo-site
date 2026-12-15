-- Admin › "Things to look for" (src/look-for.js, public/look-for.js): the family's own things for the
-- picture model to spot in photos ("fishing", "lake house", "dance recital"). `vec` is the phrase's 512
-- numbers from the model's words half (worked out in the admin's browser), as signed bytes in base64.
-- Photos where one is spotted get a spotted label with kind 'look'.
CREATE TABLE look_for (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  label TEXT NOT NULL UNIQUE,
  phrase TEXT NOT NULL,
  vec TEXT NOT NULL,
  added_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX photo_labels_kind ON photo_labels(kind, label) WHERE kind = 'look';
