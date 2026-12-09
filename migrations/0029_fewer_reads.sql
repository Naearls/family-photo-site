-- Fewer database reads. Cloudflare's free plan allows 5 million rows read a day, and a few lookups that ran
-- for every photo, or every minute in every open tab, read through the whole photo list each time.

-- Photos still waiting for a browser to check them in the background (src/photo-checks.js). Cleared once
-- a check is saved or given up on, so finding the next photo reads only the ones still to do.
ALTER TABLE photos ADD COLUMN needs_check INTEGER NOT NULL DEFAULT 1;
UPDATE photos SET needs_check = 0 WHERE faces_processed = 1
  OR id IN (SELECT photo_id FROM photo_checks WHERE status <> 'claimed' OR tries >= 4);
CREATE INDEX photos_needs_check ON photos(created_at, id) WHERE needs_check = 1 AND faces_processed = 0;

-- The Review list (oldest first) without sorting every waiting photo. Replaces photos_pending.
CREATE INDEX photos_review_queue ON photos(faces_processed, created_at, id);
DROP INDEX photos_pending;

-- iPhone photos still without their JPEG copy.
CREATE INDEX photos_heic_todo ON photos(created_at, id) WHERE content_type LIKE 'image/hei%' AND original_key IS NULL;

-- Photos and videos not yet looked at for "what's in it" (src/labels.js).
CREATE INDEX photos_labels_version ON photos(labels_version);

-- Newest photos first (the photo frame's "new photos" slideshow), without sorting every photo.
CREATE INDEX photos_added ON photos(created_at, taken_at, id);

-- Photos by day of the year ("06-20"), for tagging #birthday photos (src/birthday-tags.js), which runs
-- after most changes and used to read every person tagged on every photo each time.
CREATE INDEX photos_month_day ON photos(substr(taken_at, 6, 5));
