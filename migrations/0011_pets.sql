-- Family pets. A pet is a family member with pet = 1: tagged on photos like anyone else, but recognized by
-- how the animal looks rather than by face. Its `descriptors` hold pet samples (1280 numbers each), not faces.
ALTER TABLE people ADD COLUMN pet INTEGER NOT NULL DEFAULT 0;

-- Dogs and cats found in each photo (by the admin's browser), and which pet each one has been marked as.
-- Same shape as face_scans / photo_faces; face_count here counts animals.
CREATE TABLE pet_scans (
  photo_id TEXT PRIMARY KEY,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  face_count INTEGER NOT NULL,
  scanned_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE TABLE photo_pets (
  photo_id TEXT NOT NULL,
  idx INTEGER NOT NULL,
  box TEXT NOT NULL,              -- JSON {x, y, width, height}
  descriptor TEXT NOT NULL,       -- JSON array of 1280 numbers
  person_id INTEGER,              -- which pet it was marked as (NULL = not marked yet)
  suggested_id INTEGER,           -- the matcher's guess, confirmed when the photo is approved with that pet
  PRIMARY KEY (photo_id, idx)
);
CREATE INDEX photo_pets_person ON photo_pets(person_id);
