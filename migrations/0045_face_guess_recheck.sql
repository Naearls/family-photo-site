-- Face matching got stricter (public/faces.js, 2026-12-14): a face the site isn't sure about is left blank.
-- Photos still waiting for Review keep the names guessed under the old rule until they're matched again: the
-- Review page does that from the stored face data (no photo is downloaded), then clears the mark.
ALTER TABLE photos ADD COLUMN reguess INTEGER NOT NULL DEFAULT 0;
UPDATE photos SET reguess = 1 WHERE faces_processed = 0
  AND id IN (SELECT photo_id FROM photo_faces WHERE person_id IS NULL AND suggested_id IS NOT NULL);
CREATE INDEX photos_reguess ON photos(created_at, id) WHERE reguess = 1;
-- Videos keep no face data, so videos still waiting for Review with someone ticked are looked at again
-- (about ten frames). Their thumbnail and "what's in it" labels are kept.
UPDATE photos SET needs_check = 1 WHERE content_type LIKE 'video/%' AND faces_processed = 0
  AND id IN (SELECT photo_id FROM photo_checks WHERE people IS NOT NULL AND people <> '[]');
DELETE FROM photo_checks WHERE photo_id IN (SELECT id FROM photos WHERE content_type LIKE 'video/%' AND faces_processed = 0 AND needs_check = 1);
