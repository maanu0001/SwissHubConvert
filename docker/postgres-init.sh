#!/bin/sh
# Runs once when the database volume is initialised: creates the restricted worker role.
set -e
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<SQL
CREATE ROLE shc_worker LOGIN PASSWORD '${POSTGRES_WORKER_PASSWORD}';
GRANT CONNECT ON DATABASE "${POSTGRES_DB}" TO shc_worker;
SQL
