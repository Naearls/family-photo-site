-- Deleted photos wait here for 30 days so the admin can put them back (src/trash.js).
-- The photo's row and everything attached to it (tags, people, faces, hearts, comments...) is saved
-- in `snapshot`; its files stay in storage until it is removed for good.
CREATE TABLE trash (
  photo_id TEXT PRIMARY KEY,
  r2_key TEXT NOT NULL,           -- copied out of the snapshot so the Trash page can show it
  thumb_key TEXT,
  content_type TEXT NOT NULL,
  taken_at TEXT NOT NULL,
  caption TEXT,
  deleted_by TEXT,                -- NULL = the admin; otherwise the family member whose request was approved
  snapshot TEXT NOT NULL,         -- JSON: { photo: {...row}, rows: { table: [...rows] } }
  deleted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX trash_deleted ON trash(deleted_at);
