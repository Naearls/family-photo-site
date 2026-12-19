-- The Upload page's "Added from links" list shows how many photos from each link are still waiting
-- in Review (src/link-queue.js listJobs). Counting them reads only the waiting ones with this index,
-- not every photo in the batch.
CREATE INDEX photos_batch_pending ON photos(batch_id) WHERE faces_processed = 0;
