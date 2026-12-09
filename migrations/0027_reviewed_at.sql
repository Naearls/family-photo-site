-- When a photo was last approved on the Review page (one at a time or many at once), so Review can
-- list the recently reviewed ones and anyone can reopen one to fix it.
ALTER TABLE photos ADD COLUMN reviewed_at TEXT;
CREATE INDEX photos_reviewed ON photos(reviewed_at) WHERE reviewed_at IS NOT NULL;
