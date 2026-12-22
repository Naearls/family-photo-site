-- Photos with a dog or cat in them are looked at once more with the newer dog finder (PR 146: a white
-- doodle it took for a teddy bear, or a dog it was unsure about, is now found when it looks like a family
-- pet). The background helper does it (public/pet-recrop.js); recheck goes back to 0 when done.
ALTER TABLE pet_scans ADD COLUMN recheck INTEGER NOT NULL DEFAULT 0;
UPDATE pet_scans SET recheck = 1 WHERE face_count > 0
  OR photo_id IN (SELECT pp.photo_id FROM photo_people pp JOIN people pe ON pe.id = pp.person_id WHERE pe.pet = 1);
CREATE INDEX pet_scans_recheck ON pet_scans(photo_id) WHERE recheck = 1;
