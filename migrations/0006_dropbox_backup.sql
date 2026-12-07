-- Second copy of every original in the family's Dropbox (app folder), copied by a scheduled job.
-- When each photo was copied; NULL = still waiting, 'missing' = the original is gone from storage.
ALTER TABLE photos ADD COLUMN backed_up_at TEXT;
CREATE INDEX photos_backup_waiting ON photos(created_at) WHERE backed_up_at IS NULL;

-- Dropbox connection and report settings (app key, refresh token, report address, last results).
-- Never included in the database copy sent to Dropbox.
CREATE TABLE backup_settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

-- One row per backup run that copied something or hit a problem, for the monthly summary.
CREATE TABLE backup_runs (
  run_at TEXT NOT NULL,           -- ISO time, UTC
  copied INTEGER NOT NULL DEFAULT 0,
  bytes INTEGER NOT NULL DEFAULT 0,
  error TEXT
);
CREATE INDEX backup_runs_at ON backup_runs(run_at);
