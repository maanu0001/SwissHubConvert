-- Least privilege for the conversion/download workers: they only need the queue, file and
-- settings tables – never admin users or sessions. The role is created by the database init
-- script (docker/postgres-init.sh); without it this migration is a no-op.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'shc_worker') THEN
    GRANT USAGE ON SCHEMA public TO shc_worker;
    GRANT SELECT, INSERT, UPDATE, DELETE ON jobs, files, transient_secrets, worker_heartbeats, rate_counters TO shc_worker;
    GRANT SELECT ON settings, schema_migrations TO shc_worker;
    REVOKE ALL ON admin_users, admin_sessions FROM shc_worker;
  END IF;
END
$$;
