-- Things to look for (src/look-for.js) can learn from example photos: ones already tagged with the word
-- and ones an admin ticked in the preview. `examples` is their average picture (512 signed bytes, base64);
-- when set, photos are matched by looking like it instead of by the words.
ALTER TABLE look_for ADD COLUMN examples TEXT;
