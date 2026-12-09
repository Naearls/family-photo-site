-- Faces marked as someone that shouldn't teach the site their face (blurry, turned away, back of the head):
-- the mark stays, so the face isn't offered again, but it isn't used as a sample (src/face-samples.js).
ALTER TABLE photo_faces ADD COLUMN no_sample INTEGER NOT NULL DEFAULT 0;
ALTER TABLE photo_pets ADD COLUMN no_sample INTEGER NOT NULL DEFAULT 0;
-- Rebuild everyone's samples once, so faces too small to compare well (src/face-samples.js) drop out.
UPDATE people SET samples_stale = 1 WHERE no_faces = 0;
-- Faces of someone whose face recognition was turned off and on again lost their face data, but stayed marked,
-- so the face picker never offered those photos again. Unmarked, they're offered again (src/photo-faces.js).
UPDATE photo_faces SET person_id = NULL WHERE descriptor = '[]' AND person_id IN (SELECT id FROM people WHERE no_faces = 0);
UPDATE photo_pets SET person_id = NULL WHERE descriptor = '[]' AND person_id IN (SELECT id FROM people WHERE no_faces = 0);
