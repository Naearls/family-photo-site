-- Shared albums and folders can list only some of their photos while the rest are still uploading.
-- The site looks at each of those links again 5 minutes after it's pasted, then every 10 minutes while more keep turning up, and
-- brings them into the same group (src/link-queue.js, recheckDue).
--   recheck_at: when to look next. NULL: not being checked (single files, WeTransfer, finished, cancelled).
--   checked_at: when it was last looked at again.
--   late:       how many photos those later looks found.
ALTER TABLE link_jobs ADD COLUMN recheck_at TEXT;
ALTER TABLE link_jobs ADD COLUMN checked_at TEXT;
ALTER TABLE link_jobs ADD COLUMN late INTEGER NOT NULL DEFAULT 0;
CREATE INDEX link_jobs_recheck ON link_jobs(recheck_at) WHERE recheck_at IS NOT NULL;

-- Album and folder links pasted in the last day get checked once too (and again while more turn up).
UPDATE link_jobs SET recheck_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
  WHERE created_at > strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 day') AND status != 'stopped'
  AND kind = 'album' AND url NOT LIKE '%://we.tl/%' AND url NOT LIKE '%wetransfer.com/%';
