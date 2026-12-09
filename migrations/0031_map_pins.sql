-- The map page asks for every photo with a location, but only needs where it was taken and its small
-- picture to draw a pin. This index holds just those, for located photos only, newest first, so drawing
-- the map reads one index entry per pin instead of whole photos (src/index.js, listPhotos with geo=1).
-- The rest of a photo is fetched when its pin is tapped.
CREATE INDEX photos_map_pins ON photos(taken_at DESC, id, lat, lon, thumb_key, r2_key, content_type)
  WHERE lat IS NOT NULL AND lon IS NOT NULL;
