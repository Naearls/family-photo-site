-- Review's "Show: Photos / Videos / PDFs" (src/media-kind.js; same expression as 0034, which must match).
-- The Needs review pile of one kind, oldest first, and Recently approved of one kind, newest first, each read
-- from its own small index instead of going through the whole pile looking for that kind.
CREATE INDEX photos_review_kind ON photos((CASE WHEN substr(content_type, 1, 6) = 'video/' THEN 'video' WHEN content_type = 'application/pdf' THEN 'pdf' ELSE 'photo' END), created_at, id) WHERE faces_processed = 0;
CREATE INDEX photos_reviewed_kind ON photos((CASE WHEN substr(content_type, 1, 6) = 'video/' THEN 'video' WHEN content_type = 'application/pdf' THEN 'pdf' ELSE 'photo' END), reviewed_at) WHERE reviewed_at IS NOT NULL;
