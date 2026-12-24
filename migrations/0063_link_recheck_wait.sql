-- A link is now looked at again once everything found so far has come in, not while it's still coming
-- in (src/link-queue.js, recheckDue). After a look that found more, the next one is recheck_wait
-- minutes after those have come in too. NULL: no look has found more yet.
ALTER TABLE link_jobs ADD COLUMN recheck_wait INTEGER;
