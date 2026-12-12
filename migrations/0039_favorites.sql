-- Favorites (src/family-albums.js): one family album the site makes itself, marked special = 'favorites'.
-- The ☆ Favorite button on the photo screen and on Review puts a photo in it or takes it out, and it shows
-- on the Albums page like any hand-made album. Favorites are shared by the whole family, not per person.
-- It can't be renamed or deleted.
ALTER TABLE albums ADD COLUMN special TEXT;
CREATE UNIQUE INDEX albums_special ON albums(special) WHERE special IS NOT NULL;
INSERT INTO albums (title, note, special) VALUES ('Favorites', 'Photos starred with ☆ Favorite.', 'favorites');
