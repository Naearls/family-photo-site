-- Dogs and cats are now pictured for matching from just their own box (public/pets.js describe), not a
-- square around it that also took in the dog sitting next to them. Pet data saved before (crop 1) is redone
-- by the background helper (public/pet-recrop.js); until then it isn't used as a sample, since the two kinds
-- can't be compared. crop 0: couldn't be redone (photo gone or unreadable).
ALTER TABLE photo_pets ADD COLUMN crop INTEGER NOT NULL DEFAULT 2;
UPDATE photo_pets SET crop = 1;
ALTER TABLE face_extra_samples ADD COLUMN crop INTEGER NOT NULL DEFAULT 2;
UPDATE face_extra_samples SET crop = 1 WHERE kind = 'pet';
CREATE INDEX photo_pets_recrop ON photo_pets(photo_id, idx) WHERE crop = 1 AND descriptor <> '[]';
UPDATE people SET samples_stale = 1 WHERE pet = 1;
