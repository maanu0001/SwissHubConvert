#!/usr/bin/env bash
# Creates .env from .env.example with cryptographically random secrets (never overwrites).
set -euo pipefail
cd "$(dirname "$0")/.."
if [ -f .env ]; then echo ".env existiert bereits – nichts geändert."; exit 0; fi
rnd() { openssl rand -hex "$1"; }
cp .env.example .env
sed -i "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(rnd 24)|; s|^POSTGRES_WORKER_PASSWORD=.*|POSTGRES_WORKER_PASSWORD=$(rnd 24)|; s|^APP_SECRET=.*|APP_SECRET=$(rnd 32)|" .env
chmod 600 .env
echo ".env mit zufälligen Geheimnissen erstellt (Rechte 600)."
