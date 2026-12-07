-- Faces found in each photo (by the admin's browser), and who each one has been marked as.
-- Lets the face picker show only photos that still have faces nobody has marked.
-- (0006 and 0008 are used by other branches; the migrations are independent.)
CREATE TABLE face_scans (
  photo_id TEXT PRIMARY KEY,
  width INTEGER NOT NULL,         -- size of the image the boxes were measured on
  height INTEGER NOT NULL,
  face_count INTEGER NOT NULL,
  scanned_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE TABLE photo_faces (
  photo_id TEXT NOT NULL,
  idx INTEGER NOT NULL,           -- position in the scan
  box TEXT NOT NULL,              -- JSON {x, y, width, height}
  descriptor TEXT NOT NULL,       -- JSON array of 128 numbers
  person_id INTEGER,              -- who it was marked as (NULL = not marked yet)
  suggested_id INTEGER,           -- face matcher's guess, confirmed when the photo is approved with that person
  PRIMARY KEY (photo_id, idx)
);
CREATE INDEX photo_faces_person ON photo_faces(person_id);
