-- Share links (src/share.js): a secret link to one photo or video, one album, or a hand-picked list of photos, that works
-- without the family password. Anyone signed in can make one or stop one.
CREATE TABLE share_links (
  token TEXT PRIMARY KEY,               -- the secret part of the link: /s/<token>
  kind TEXT NOT NULL CHECK (kind IN ('photo', 'album', 'list')),
  target TEXT NOT NULL,                 -- photo id, album key (src/albums.js), or 'list'
  title TEXT,                           -- album title when it was shared, or the list's name
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  expires_at TEXT,                      -- NULL = until someone stops it
  revoked_at TEXT,                      -- set when someone presses "Stop sharing"
  views INTEGER NOT NULL DEFAULT 0,
  last_viewed_at TEXT
);
CREATE INDEX share_links_target ON share_links(kind, target);

-- The photos in a hand-picked list, in the order they were picked.
CREATE TABLE share_link_photos (
  token TEXT NOT NULL REFERENCES share_links(token),
  photo_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  PRIMARY KEY (token, photo_id)
);
