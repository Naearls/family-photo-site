-- Small square "tile" copies for the photo grids (400 × 400 px, about a third the size of the 800 px
-- thumbnail). Stored at tiles/... next to thumbs/... (same path after the folder). tile_done = 1 once made;
-- the background helper makes the rest from the 800 px copy, newest first (photos_tile_todo).
ALTER TABLE photos ADD COLUMN tile_done INTEGER NOT NULL DEFAULT 0;
CREATE INDEX photos_tile_todo ON photos(taken_at DESC, id) WHERE tile_done = 0 AND thumb_key IS NOT NULL;
