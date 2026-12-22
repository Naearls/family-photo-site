-- Every photo still waiting in Review gets the second look for dogs and cats too (see
-- 0057), not only ones that already had a pet box or tag. Review photos are rechecked first (photo-faces.js).
UPDATE pet_scans SET recheck = 1 WHERE recheck = 0
  AND photo_id IN (SELECT id FROM photos WHERE faces_processed = 0 AND content_type LIKE 'image/%');
