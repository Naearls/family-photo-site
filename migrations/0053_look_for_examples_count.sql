-- Photo scanning priorities (src/look-for.js) learn from every photo tagged with them. How many tagged
-- photos the saved example average was made from, so the hourly job only redoes it when that changes.
ALTER TABLE look_for ADD COLUMN examples_n INTEGER;

-- Photos someone already ticked for a priority (saved with score 1, unlike the scan's own guesses) get it
-- as a real tag now, like newly ticked ones do.
INSERT OR IGNORE INTO tags (photo_id, tag)
  SELECT l.photo_id, l.label FROM photo_labels l JOIN look_for f ON f.label = l.label
  WHERE l.kind = 'look' AND l.hidden = 0 AND l.score = 1 AND EXISTS (SELECT 1 FROM photos WHERE id = l.photo_id);
DELETE FROM photo_labels WHERE kind = 'look' AND hidden = 0 AND score = 1 AND label IN (SELECT label FROM look_for);
