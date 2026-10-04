#!/bin/sh
# Applies migrations (and creates the initial admin on first start), then starts Next.js.
set -e
node dist/migrate.mjs
exec node server.js
