-- SwissHub Convert – initial schema

CREATE TABLE IF NOT EXISTS settings (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Original uploads and generated results. Files live on the private storage volume
-- under a random internal name; `storage_path` is relative to STORAGE_DIR.
CREATE TABLE IF NOT EXISTS files (
  id             uuid PRIMARY KEY,
  kind           text NOT NULL CHECK (kind IN ('input', 'output')),
  storage_path   text,
  original_name  text NOT NULL,
  format         text,
  mime           text,
  size_bytes     bigint NOT NULL DEFAULT 0,
  status         text NOT NULL DEFAULT 'ready' CHECK (status IN ('uploading', 'ready', 'rejected')),
  access_hash    bytea NOT NULL,
  client_hash    text,
  meta           jsonb NOT NULL DEFAULT '{}',
  preview_path   text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL,
  deleted_at     timestamptz
);
CREATE INDEX IF NOT EXISTS files_expires_idx ON files (expires_at) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS files_created_idx ON files (created_at);

-- Jobs double as the persistent queue and as history.
CREATE TABLE IF NOT EXISTS jobs (
  id               uuid PRIMARY KEY,
  batch_id         uuid,
  tool             text NOT NULL,
  category         text NOT NULL,
  source_format    text,
  target_format    text,
  input_file_ids   uuid[] NOT NULL DEFAULT '{}',
  output_file_id   uuid REFERENCES files(id) ON DELETE SET NULL,
  options          jsonb NOT NULL DEFAULT '{}',
  queue            text NOT NULL DEFAULT 'main',
  status           text NOT NULL CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'canceled')),
  stage            text,
  progress         real,
  error_code       text,
  error_message    text,
  warnings         jsonb NOT NULL DEFAULT '[]',
  result_info      jsonb,
  attempts         int NOT NULL DEFAULT 0,
  max_attempts     int NOT NULL DEFAULT 2,
  priority         int NOT NULL DEFAULT 0,
  cancel_requested boolean NOT NULL DEFAULT false,
  locked_by        text,
  lease_until      timestamptz,
  access_hash      bytea NOT NULL,
  client_hash      text,
  input_name       text,
  input_size       bigint,
  output_size      bigint,
  parent_job_id    uuid,
  created_at       timestamptz NOT NULL DEFAULT now(),
  started_at       timestamptz,
  finished_at      timestamptz,
  files_deleted_at timestamptz
);
CREATE INDEX IF NOT EXISTS jobs_queue_idx ON jobs (queue, priority DESC, created_at) WHERE status = 'queued';
CREATE INDEX IF NOT EXISTS jobs_running_idx ON jobs (lease_until) WHERE status = 'running';
CREATE INDEX IF NOT EXISTS jobs_created_idx ON jobs (created_at DESC);
CREATE INDEX IF NOT EXISTS jobs_client_idx ON jobs (client_hash, created_at DESC);
CREATE INDEX IF NOT EXISTS jobs_batch_idx ON jobs (batch_id);

-- Short-lived secrets (PDF passwords). UNLOGGED: never written to the WAL, truncated after a crash.
-- Values are AES-256-GCM encrypted with a key derived from APP_SECRET and deleted as soon as the
-- worker has read them or the job ends.
CREATE UNLOGGED TABLE IF NOT EXISTS transient_secrets (
  job_id      uuid PRIMARY KEY,
  ciphertext  bytea NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS rate_counters (
  key          text NOT NULL,
  window_start timestamptz NOT NULL,
  count        bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (key, window_start)
);
CREATE INDEX IF NOT EXISTS rate_counters_window_idx ON rate_counters (window_start);

CREATE TABLE IF NOT EXISTS admin_users (
  id                    uuid PRIMARY KEY,
  username              text NOT NULL UNIQUE,
  password_hash         text NOT NULL,
  must_change_password  boolean NOT NULL DEFAULT true,
  created_at            timestamptz NOT NULL DEFAULT now(),
  password_changed_at   timestamptz,
  last_login_at         timestamptz
);

CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash    bytea PRIMARY KEY,
  user_id       uuid NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS worker_heartbeats (
  worker_id     text PRIMARY KEY,
  queues        text[] NOT NULL,
  hostname      text,
  concurrency   int NOT NULL,
  running_jobs  int NOT NULL DEFAULT 0,
  tools         jsonb NOT NULL DEFAULT '{}',
  started_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS schema_migrations (
  name        text PRIMARY KEY,
  applied_at  timestamptz NOT NULL DEFAULT now()
);
