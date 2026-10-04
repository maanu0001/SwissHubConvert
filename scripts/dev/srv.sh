#!/usr/bin/env bash
# Local dev helper: start/stop the production server and worker with pid files.
cd "$(dirname "$0")/../.."
set -a; . ./.env.dev; set +a
case "$1" in
  stop)
    for f in /tmp/shc-next.pid /tmp/shc-worker.pid; do [ -f $f ] && kill $(cat $f) 2>/dev/null; rm -f $f; done
    # fall back: kill listeners on :3000
    fuser -k 3000/tcp 2>/dev/null; true ;;
  start)
    PORT=3000 nohup node_modules/.bin/next start > /tmp/next.log 2>&1 & echo $! > /tmp/shc-next.pid
    nohup node dist/worker.mjs > /tmp/worker.log 2>&1 & echo $! > /tmp/shc-worker.pid
    sleep 4; curl -s -o /dev/null -w "next: %{http_code}\n" localhost:3000/ ;;
esac
