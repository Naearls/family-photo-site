-- Files shared straight from the Upload page without adding them to the site (src/share.js).
-- They live only here and under shared/ in storage, never in photos, so the timeline, Review, search,
-- albums, the map and the backup never see them. Their link is a share_links row with kind 'list'
-- and target 'upload'.
CREATE TABLE share_files (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL REFERENCES share_links(token),
  r2_key TEXT NOT NULL,                 -- the file exactly as chosen (shared/<id>.<ext>)
  view_key TEXT,                        -- JPEG copy of an iPhone (HEIC) photo, for browsers that can't show HEIC
  content_type TEXT NOT NULL,
  filename TEXT,
  position INTEGER NOT NULL,
  removed_at TEXT                       -- files deleted from storage after the link stopped or ended
);
CREATE INDEX share_files_token ON share_files(token, position);
