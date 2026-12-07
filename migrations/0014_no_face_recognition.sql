-- People tagged on photos without face recognition (other families' kids, say). With no_faces = 1 the site keeps
-- no face samples for them, never suggests them from a face, and when one of their faces is marked in a photo
-- only the box is kept: the face data for it is wiped.
ALTER TABLE people ADD COLUMN no_faces INTEGER NOT NULL DEFAULT 0;
