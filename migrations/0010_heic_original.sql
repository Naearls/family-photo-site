-- iPhone (HEIC) photos only open in Safari. A browser turns each one into a JPEG and the
-- site shows that instead; the HEIC file is kept untouched in storage, and its key is here.
-- (0006 is used by another branch; the migrations are independent.)
ALTER TABLE photos ADD COLUMN original_key TEXT;
