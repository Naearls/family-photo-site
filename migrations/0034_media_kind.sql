-- The timeline's "Show: Photos / Videos / PDFs" filter. Each kind of file has its own run of this index,
-- newest first, so showing only videos (or only PDFs) reads just those, not every photo looking for them
-- (src/media-kind.js; the expression there must stay exactly the same as this one).
CREATE INDEX photos_media_kind ON photos((CASE WHEN substr(content_type, 1, 6) = 'video/' THEN 'video' WHEN content_type = 'application/pdf' THEN 'pdf' ELSE 'photo' END), taken_at DESC, id);
