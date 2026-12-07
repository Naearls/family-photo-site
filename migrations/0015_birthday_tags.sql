-- Photos the site has tagged #birthday by itself (taken on the birthday of someone in the photo).
-- Each photo is tagged at most once, so if someone takes the tag off it stays off (src/birthday-tags.js).
CREATE TABLE birthday_tagged (
  photo_id TEXT PRIMARY KEY,
  tagged_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
