-- "Describe it" search (public/describe-search.js): each photo's 512 numbers from the in-browser picture
-- model (MobileCLIP-S0, public/scenes.js), saved with its spotted labels, as 512 signed bytes in base64. Browsers
-- fetch only the ones changed since they last looked (updated_at, in milliseconds), so a search doesn't
-- read every photo.
CREATE TABLE photo_vectors (
  photo_id TEXT PRIMARY KEY,
  vec TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX photo_vectors_updated ON photo_vectors(updated_at, photo_id);
CREATE TRIGGER photo_vectors_gone AFTER DELETE ON photos BEGIN DELETE FROM photo_vectors WHERE photo_id = OLD.id; END;
