-- Review's search box: typing a name finds photos where a face (or pet) is guessed to be that person but
-- nobody has approved it yet (src/search.js, buildWhere with guessesToo). Each guess lookup reads its own index.
CREATE INDEX photo_faces_suggested ON photo_faces(suggested_id) WHERE suggested_id IS NOT NULL;
CREATE INDEX photo_pets_suggested ON photo_pets(suggested_id) WHERE suggested_id IS NOT NULL;
