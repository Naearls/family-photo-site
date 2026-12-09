-- Look-alike photos found by index instead of by reading every photo (src/near-dupes.js).
-- A picture fingerprint is 32 hex digits (128 bits); copies of one picture differ by at most 8 bits.
-- Cut into 9 pieces, two fingerprints 8 bits apart can differ in at most 8 pieces, so at least one piece
-- is exactly the same. Each piece gets its own index, and a new photo only reads the photos that share
-- a piece with it. The pieces must match FP_BANDS in src/near-dupes.js.
CREATE INDEX photos_fp_band0 ON photos(substr(fp, 1, 4));
CREATE INDEX photos_fp_band1 ON photos(substr(fp, 5, 4));
CREATE INDEX photos_fp_band2 ON photos(substr(fp, 9, 4));
CREATE INDEX photos_fp_band3 ON photos(substr(fp, 13, 4));
CREATE INDEX photos_fp_band4 ON photos(substr(fp, 17, 4));
CREATE INDEX photos_fp_band5 ON photos(substr(fp, 21, 3));
CREATE INDEX photos_fp_band6 ON photos(substr(fp, 24, 3));
CREATE INDEX photos_fp_band7 ON photos(substr(fp, 27, 3));
CREATE INDEX photos_fp_band8 ON photos(substr(fp, 30, 3));
