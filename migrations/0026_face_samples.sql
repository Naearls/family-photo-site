-- Face recognition learns from every confirmed face, spread across the years (src/face-samples.js).
-- people.descriptors becomes a list the site rebuilds from the faces marked as each person, plus the
-- samples added from files (face_extra_samples). sample_years says which year each one is from.
ALTER TABLE people ADD COLUMN sample_years TEXT NOT NULL DEFAULT '[]';
ALTER TABLE people ADD COLUMN samples_stale INTEGER NOT NULL DEFAULT 1;

CREATE TABLE face_extra_samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'face',
  descriptor TEXT NOT NULL,
  photo_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX face_extra_samples_person ON face_extra_samples(person_id, kind);
CREATE INDEX face_extra_samples_photo ON face_extra_samples(photo_id);

-- Samples kept so far that aren't a face marked on a photo (added from files, or before faces were stored)
-- are kept as extra samples, so rebuilding the list doesn't lose them.
INSERT INTO face_extra_samples (person_id, kind, descriptor)
  SELECT pe.id, CASE WHEN pe.pet THEN 'pet' ELSE 'face' END, j.value
  FROM people pe, json_each(pe.descriptors) j
  WHERE pe.no_faces = 0
    AND NOT EXISTS (SELECT 1 FROM photo_faces f WHERE f.person_id = pe.id AND f.descriptor = j.value)
    AND NOT EXISTS (SELECT 1 FROM photo_pets f WHERE f.person_id = pe.id AND f.descriptor = j.value);

-- Catch-up: on approved photos with exactly one face and one person tagged, that face is theirs.
UPDATE photo_faces SET person_id = (SELECT pp.person_id FROM photo_people pp JOIN people pe ON pe.id = pp.person_id
    WHERE pp.photo_id = photo_faces.photo_id AND pe.pet = 0)
  WHERE person_id IS NULL AND descriptor <> '[]'
    AND photo_id IN (SELECT id FROM photos WHERE faces_processed = 1)
    AND (SELECT COUNT(*) FROM photo_faces x WHERE x.photo_id = photo_faces.photo_id) = 1
    AND (SELECT COUNT(*) FROM photo_people pp JOIN people pe ON pe.id = pp.person_id
      WHERE pp.photo_id = photo_faces.photo_id AND pe.pet = 0) = 1
    AND (SELECT pe.no_faces FROM photo_people pp JOIN people pe ON pe.id = pp.person_id
      WHERE pp.photo_id = photo_faces.photo_id AND pe.pet = 0) = 0;
UPDATE photo_pets SET person_id = (SELECT pp.person_id FROM photo_people pp JOIN people pe ON pe.id = pp.person_id
    WHERE pp.photo_id = photo_pets.photo_id AND pe.pet = 1)
  WHERE person_id IS NULL AND descriptor <> '[]'
    AND photo_id IN (SELECT id FROM photos WHERE faces_processed = 1)
    AND (SELECT COUNT(*) FROM photo_pets x WHERE x.photo_id = photo_pets.photo_id) = 1
    AND (SELECT COUNT(*) FROM photo_people pp JOIN people pe ON pe.id = pp.person_id
      WHERE pp.photo_id = photo_pets.photo_id AND pe.pet = 1) = 1;
INSERT OR IGNORE INTO face_sample_photos (person_id, photo_id)
  SELECT person_id, photo_id FROM photo_faces WHERE person_id IS NOT NULL AND descriptor <> '[]'
  UNION SELECT person_id, photo_id FROM photo_pets WHERE person_id IS NOT NULL AND descriptor <> '[]';
