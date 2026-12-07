-- Spot the same photo sent twice, and group photos that arrived in the same email.
ALTER TABLE photos ADD COLUMN hash TEXT;
ALTER TABLE photos ADD COLUMN batch_id TEXT;
CREATE UNIQUE INDEX photos_hash ON photos(hash) WHERE hash IS NOT NULL;
CREATE INDEX photos_batch ON photos(batch_id);
