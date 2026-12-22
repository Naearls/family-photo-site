-- The second look for dogs and cats (0057, 0058) is only for photos still waiting in Review: approved photos
-- were already checked and tagged by a person.
UPDATE pet_scans SET recheck = 0 WHERE recheck = 1 AND photo_id IN (SELECT id FROM photos WHERE faces_processed = 1);
