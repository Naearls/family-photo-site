-- Places the family names themselves (src/named-places.js): "Mamaw's house" instead of "Barren County, Kentucky".
-- A named place is a spot and a distance around it; every photo taken inside shows the family's name on the photo
-- screen and in Review, and the name is searchable (it goes first in the photo's place_names, which migration 0041
-- puts in the search index). Anyone signed in can name, rename or remove one.
CREATE TABLE named_places (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  radius_m INTEGER NOT NULL DEFAULT 150,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- Which named place a photo is in (NULL: none), so a place's photos can be counted and Review's
-- "Group by place" headings can use the family's name.
ALTER TABLE photos ADD COLUMN place_named_id INTEGER;
CREATE INDEX photos_place_named ON photos(place_named_id) WHERE place_named_id IS NOT NULL;

-- A photo given a different position is looked up again (migration 0041), named place included.
CREATE TRIGGER photos_place_named_moved AFTER UPDATE OF lat, lon ON photos WHEN OLD.lat IS NOT NEW.lat OR OLD.lon IS NOT NEW.lon BEGIN
  UPDATE photos SET place_named_id = NULL WHERE id = NEW.id;
END;
