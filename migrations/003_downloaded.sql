-- Results are deleted right after their download: remember when that happened (admin statistics).
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS downloaded_at timestamptz;
CREATE INDEX IF NOT EXISTS jobs_downloaded_idx ON jobs (downloaded_at) WHERE downloaded_at IS NOT NULL;
