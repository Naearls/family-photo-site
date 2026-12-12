-- Links pasted on the Upload page wait here and are brought in by the server (src/link-queue.js),
-- so people can leave the page, close the browser, or queue up several albums one after another.
-- One row per pasted link; counts are kept up to date as items come in, so showing progress reads
-- only these rows.
CREATE TABLE link_jobs (
  id TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  kind TEXT NOT NULL,                       -- album or file
  title TEXT,
  status TEXT NOT NULL DEFAULT 'waiting',   -- waiting, running, done, stopped
  total INTEGER NOT NULL DEFAULT 0,
  added INTEGER NOT NULL DEFAULT 0,
  dup INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  meta TEXT NOT NULL,                       -- who added it, tags, people (as an upload's details)
  batch_id TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at TEXT,
  finished_at TEXT
);
CREATE INDEX link_jobs_open ON link_jobs(created_at) WHERE status IN ('waiting', 'running');
CREATE INDEX link_jobs_recent ON link_jobs(created_at);

-- Each photo or video still to bring in. Rows go once their link is finished.
CREATE TABLE link_job_items (
  job_id TEXT NOT NULL,
  n INTEGER NOT NULL,
  item TEXT NOT NULL,                       -- what /link/look found (JSON)
  status TEXT NOT NULL DEFAULT 'waiting',   -- waiting, working
  tries INTEGER NOT NULL DEFAULT 0,
  claimed_at TEXT,
  PRIMARY KEY (job_id, n)
) WITHOUT ROWID;
CREATE INDEX link_job_items_todo ON link_job_items(job_id, status, n);
