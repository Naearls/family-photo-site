-- A short note or label on each link in the Upload page's list ("Lake trip with the cousins"), typed
-- while its photos are still coming in or after (src/link-queue.js setNote). NULL: none.
ALTER TABLE link_jobs ADD COLUMN note TEXT;
