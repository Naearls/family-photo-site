-- Search by place (src/places.js): where a photo was taken, as names ("Holiday World & Splashin' Safari",
-- "Santa Claus", "Spencer County", "Indiana", "United States"), looked up once from its GPS position by the
-- every-minute job and kept on the photo. Their words go in the search index (migrations/0033_search_index.sql)
-- as src 'p', so typing Michigan or Holiday World finds photos taken there without reading every photo.
ALTER TABLE photos ADD COLUMN place_label TEXT;  -- shown on the photo screen: "Holiday World, Santa Claus, Indiana"
ALTER TABLE photos ADD COLUMN place_names TEXT;  -- JSON list of every name the place goes by, for search
ALTER TABLE photos ADD COLUMN place_at TEXT;     -- when it was looked up (NULL: not yet)

-- What one spot (about 100 m square) is called, so photos taken there later need no lookup.
CREATE TABLE places (
  cell TEXT PRIMARY KEY,  -- "38.120,-86.913"
  label TEXT,
  names TEXT NOT NULL DEFAULT '[]',
  fetched_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- Photos with a GPS position whose place hasn't been looked up: the job reads only these.
CREATE INDEX photos_place_todo ON photos(created_at, id) WHERE lat IS NOT NULL AND place_at IS NULL;

CREATE TRIGGER search_place_add AFTER INSERT ON photos WHEN NEW.place_names IS NOT NULL BEGIN
  INSERT OR IGNORE INTO search_words (word, src, photo_id, origin)
    SELECT DISTINCT substr(w.value, 1, 40), 'p', NEW.id, n.value FROM json_each(CASE WHEN json_valid(NEW.place_names) THEN NEW.place_names ELSE '[]' END) n, json_each((CASE WHEN json_valid('["' || replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(lower(COALESCE(n.value, '')), '.', ' '), ',', ' '), '!', ' '), '?', ' '), ';', ' '), ':', ' '), '"', ' '), '''', ' '), '(', ' '), ')', ' '), '[', ' '), ']', ' '), '{', ' '), '}', ' '), '#', ' '), '-', ' '), '/', ' '), '\', ' '), '&', ' '), '*', ' '), '+', ' '), '=', ' '), '<', ' '), '>', ' '), '|', ' '), '~', ' '), '@', ' '), '’', ' '), '‘', ' '), '“', ' '), '”', ' '), '…', ' '), '–', ' '), '—', ' '), char(10), ' '), char(13), ' '), char(9), ' '), ' ', '","') || '"]') THEN '["' || replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(lower(COALESCE(n.value, '')), '.', ' '), ',', ' '), '!', ' '), '?', ' '), ';', ' '), ':', ' '), '"', ' '), '''', ' '), '(', ' '), ')', ' '), '[', ' '), ']', ' '), '{', ' '), '}', ' '), '#', ' '), '-', ' '), '/', ' '), '\', ' '), '&', ' '), '*', ' '), '+', ' '), '=', ' '), '<', ' '), '>', ' '), '|', ' '), '~', ' '), '@', ' '), '’', ' '), '‘', ' '), '“', ' '), '”', ' '), '…', ' '), '–', ' '), '—', ' '), char(10), ' '), char(13), ' '), char(9), ' '), ' ', '","') || '"]' ELSE '[]' END)) w WHERE n.type = 'text' AND w.value <> '';
END;
CREATE TRIGGER search_place_change AFTER UPDATE OF place_names ON photos WHEN OLD.place_names IS NOT NEW.place_names BEGIN
  DELETE FROM search_words WHERE photo_id = NEW.id AND src = 'p';
  INSERT OR IGNORE INTO search_words (word, src, photo_id, origin)
    SELECT DISTINCT substr(w.value, 1, 40), 'p', NEW.id, n.value FROM json_each(CASE WHEN json_valid(NEW.place_names) THEN NEW.place_names ELSE '[]' END) n, json_each((CASE WHEN json_valid('["' || replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(lower(COALESCE(n.value, '')), '.', ' '), ',', ' '), '!', ' '), '?', ' '), ';', ' '), ':', ' '), '"', ' '), '''', ' '), '(', ' '), ')', ' '), '[', ' '), ']', ' '), '{', ' '), '}', ' '), '#', ' '), '-', ' '), '/', ' '), '\', ' '), '&', ' '), '*', ' '), '+', ' '), '=', ' '), '<', ' '), '>', ' '), '|', ' '), '~', ' '), '@', ' '), '’', ' '), '‘', ' '), '“', ' '), '”', ' '), '…', ' '), '–', ' '), '—', ' '), char(10), ' '), char(13), ' '), char(9), ' '), ' ', '","') || '"]') THEN '["' || replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(lower(COALESCE(n.value, '')), '.', ' '), ',', ' '), '!', ' '), '?', ' '), ';', ' '), ':', ' '), '"', ' '), '''', ' '), '(', ' '), ')', ' '), '[', ' '), ']', ' '), '{', ' '), '}', ' '), '#', ' '), '-', ' '), '/', ' '), '\', ' '), '&', ' '), '*', ' '), '+', ' '), '=', ' '), '<', ' '), '>', ' '), '|', ' '), '~', ' '), '@', ' '), '’', ' '), '‘', ' '), '“', ' '), '”', ' '), '…', ' '), '–', ' '), '—', ' '), char(10), ' '), char(13), ' '), char(9), ' '), ' ', '","') || '"]' ELSE '[]' END)) w WHERE n.type = 'text' AND w.value <> '';
END;
-- A photo given a different position (a merged copy's, or a re-read date and place) is looked up again.
CREATE TRIGGER photos_place_moved AFTER UPDATE OF lat, lon ON photos WHEN OLD.lat IS NOT NEW.lat OR OLD.lon IS NOT NEW.lon BEGIN
  UPDATE photos SET place_label = NULL, place_names = NULL, place_at = NULL WHERE id = NEW.id;
END;
