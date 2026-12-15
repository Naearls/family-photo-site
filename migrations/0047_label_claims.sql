-- "What's in it" catch-up in the background (public/photo-helper.js): any computer with the site open
-- looks at photos not scanned by the current rules (photos.labels_version). One browser at a time "claims"
-- a photo, so two computers don't look at the same one; a claim older than a few minutes (the page was
-- closed) can be taken over, up to a few tries. The row goes once the photo's labels are saved.
CREATE TABLE label_claims (
  photo_id TEXT PRIMARY KEY,
  claimed_at TEXT,
  tries INTEGER NOT NULL DEFAULT 0
);
