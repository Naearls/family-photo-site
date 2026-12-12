-- Who was recognized in a video (people ids, as JSON). Videos get no face boxes: the browser looks at about
-- ten frames and the people it recognizes are ticked on the Review page (public/faces.js peopleInFrames).
ALTER TABLE photo_checks ADD COLUMN people TEXT;
-- Videos still waiting for Review were checked before faces were looked for in videos: check them again.
-- Their thumbnail and "what's in it" labels are kept, so only the faces are looked for.
DELETE FROM photo_checks WHERE photo_id IN (SELECT id FROM photos WHERE content_type LIKE 'video/%' AND faces_processed = 0);
UPDATE photos SET needs_check = 1 WHERE content_type LIKE 'video/%' AND faces_processed = 0;
