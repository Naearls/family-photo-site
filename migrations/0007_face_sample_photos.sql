-- Which photo each face sample was taken from, so the face picker can leave out photos already used for that person.
-- (Numbered 0007 so it doesn't clash with the Dropbox backup's 0006; the two are independent.)
CREATE TABLE face_sample_photos (
  person_id INTEGER NOT NULL,
  photo_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  PRIMARY KEY (person_id, photo_id)
);
CREATE INDEX face_sample_photos_photo ON face_sample_photos(photo_id);
