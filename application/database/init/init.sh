#!/usr/bin/env bash
# One-off job run by the crdb-init container:
#   1. initialise the 3-node CockroachDB cluster (only the first time),
#   2. create the three service databases,
#   3. apply numbered migrations exactly once each (recorded in schema_migrations).
# Safe to run again: every step checks what already exists (MNT-1, MNT-3).
set -euo pipefail

HOST="${CRDB_INIT_HOST:-crdb1}"
SQL=(cockroach sql --insecure --host="$HOST")

echo "[init] waiting for $HOST and initialising the cluster"
until out=$(cockroach init --insecure --host="$HOST" 2>&1) || grep -q "already been initialized" <<<"$out"; do
  echo "[init] $HOST not ready yet: ${out##*$'\n'}"
  sleep 2
done
echo "[init] cluster initialised"

until "${SQL[@]}" -e "SELECT 1" >/dev/null 2>&1; do sleep 1; done

for db in orders_db inventory_db payments_db; do
  "${SQL[@]}" -e "CREATE DATABASE IF NOT EXISTS ${db}"
  "${SQL[@]}" -d "$db" -e "CREATE TABLE IF NOT EXISTS schema_migrations (version STRING PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())"
  dir="/migrations/${db%_db}"
  for file in $(ls "$dir"/*.sql | sort); do
    version="$(basename "$file" .sql)"
    applied="$("${SQL[@]}" -d "$db" --format=csv -e "SELECT count(*) FROM schema_migrations WHERE version = '${version}'" | tail -n 1)"
    if [ "$applied" = "0" ]; then
      "${SQL[@]}" -d "$db" -f "$file"
      "${SQL[@]}" -d "$db" -e "INSERT INTO schema_migrations (version) VALUES ('${version}')"
      echo "[init] ${db}: applied ${version}"
    else
      echo "[init] ${db}: ${version} already applied"
    fi
  done
done

echo "[init] replication settings of the default zone:"
"${SQL[@]}" -e "SHOW ZONE CONFIGURATION FROM RANGE default"
echo "[init] done"
