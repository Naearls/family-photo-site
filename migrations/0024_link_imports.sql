-- Photos brought in from a link on the Upload page (src/link-import.js), such as an iCloud shared
-- album. "source" names the item where it came from (icloud:<Apple's id for the file>, or
-- link:<the share link>), so pasting the same album again later only brings in what's new, and a
-- photo someone deleted on purpose doesn't come back.
CREATE TABLE link_imports (
  source TEXT PRIMARY KEY,
  photo_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX link_imports_photo ON link_imports(photo_id);
