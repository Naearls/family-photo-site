-- Links pasted on the Upload page come in strictly one at a time, in line order (src/link-queue.js),
-- and can be paused, resumed or cancelled.
--   line:    place in the line (ms). Starts as when the link was added; Resume puts a paused link
--            just behind the one coming in now.
--   removed: 1 when it was cancelled with "also remove the items already added".
-- Status gains 'paused'. 'stopped' now means cancelled.
ALTER TABLE link_jobs ADD COLUMN line REAL;
ALTER TABLE link_jobs ADD COLUMN removed INTEGER NOT NULL DEFAULT 0;
UPDATE link_jobs SET line = (julianday(created_at) - 2440587.5) * 86400000.0;
CREATE INDEX link_jobs_line ON link_jobs(line) WHERE status IN ('waiting', 'running');
CREATE INDEX link_jobs_paused ON link_jobs(line) WHERE status = 'paused';

-- The photos each link brought onto the site itself (not ones already there), so Cancel can
-- send just those to the Trash. An emailed link shares its batch with the email's attachments,
-- so the batch alone can't say which came from the link.
CREATE TABLE link_job_photos (
  job_id TEXT NOT NULL,
  photo_id TEXT NOT NULL,
  PRIMARY KEY (job_id, photo_id)
) WITHOUT ROWID;
