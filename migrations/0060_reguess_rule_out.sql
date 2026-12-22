-- Face matching now rules out people already named on another face of the photo (public/faces.js, 2026-12-21).
-- Photos waiting for Review with two or more faces and one still blank are matched again from their stored face
-- data the next time Review opens, as in migration 0045. Faces someone marked stay as they are.
UPDATE photos SET reguess = 1 WHERE faces_processed = 0
  AND id IN (SELECT photo_id FROM photo_faces GROUP BY photo_id
    HAVING COUNT(*) > 1 AND SUM(person_id IS NULL AND suggested_id IS NULL AND descriptor <> '[]') > 0);
