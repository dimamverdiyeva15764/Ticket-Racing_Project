#!/usr/bin/env bash
# Controlled failure experiments (bonus B2). Run from application/:  bash tools/experiments/faults.sh <experiment> [run]
# Load: HR holds/s + BR reads/s (default 10 + 20, a rate this single laptop sustains; override: HR=30 BR=50 bash …).
# Every experiment starts a fixed-rate load (tools/experiments/run.py timeline), injects ONE fault with
# Docker at a known second, and saves the per-request CSV, per-second timeline and audit to
# phase-2/evidence/experiments/<experiment>/. Only our own local containers are touched.
set -euo pipefail
cd "$(dirname "$0")/../.."
export MSYS_NO_PATHCONV=1
EXP="${1:?experiment}"; RUN="${2:-1}"
EV=../phase-2/evidence/experiments/$EXP; mkdir -p "$EV"
LOG="$EV/run${RUN}_events.log"; : > "$LOG"
note() { echo "$(date -u +%H:%M:%S.%3N) $*" | tee -a "$LOG"; }
crdb() { docker compose exec -T crdb1 cockroach "$@" --insecure 2>/dev/null; }
healthy() { until [ "$(docker inspect -f '{{.State.Health.Status}}' "$1" 2>/dev/null)" = healthy ]; do sleep 1; done; }

# start load in the background; returns once the load generator printed READY (load begins now)
start_load() {  # $1 duration  $2 hold rate  $3 browse rate
  docker compose --profile tools run --rm tests python -m tools.experiments.run timeline \
    --name "$EXP" --run "$RUN" --duration "$1" --hold-rate "$2" --browse-rate "$3" > "$EV/run${RUN}_stdout.txt" 2>&1 &
  LOAD_PID=$!
  until grep -q READY "$EV/run${RUN}_stdout.txt" 2>/dev/null; do sleep 0.5; done
  note "load started (${2} holds/s + ${3} reads/s for ${1}s)"
}
at() { local target=$1; while [ "$(( $(date +%s) - T0 ))" -lt "$target" ]; do sleep 0.2; done; }
finish() { wait "$LOAD_PID" || true; note "load finished"; }

case "$EXP" in
  node-kill)          # AVL-1, FT-1, FT-2, LIV-4: crash one CockroachDB node under load, bring it back
    start_load 90 ${HR:-10} ${BR:-20}; T0=$(date +%s)
    at 30; note "FAULT docker kill crdb2"; docker kill ticketrace-crdb2-1 >/dev/null
    at 60; note "RECOVER docker start crdb2"; docker start ticketrace-crdb2-1 >/dev/null
    finish; sleep 20
    crdb node status --ranges --format=tsv > "$EV/run${RUN}_node_status_after.tsv"
    note "node status after recovery saved" ;;
  two-down)           # FT-1 (f = 2), AVL-2 writes part: no quorum -> fast 503, nothing partial, recovery
    start_load 70 ${HR:-10} ${BR:-20}; T0=$(date +%s)
    at 20; note "FAULT docker stop crdb2 crdb3 (quorum lost)"; docker stop -t 0 ticketrace-crdb2-1 ticketrace-crdb3-1 >/dev/null
    at 40; note "RECOVER docker start crdb2"; docker start ticketrace-crdb2-1 >/dev/null
    at 45; docker start ticketrace-crdb3-1 >/dev/null; note "RECOVER docker start crdb3"
    finish; sleep 15; crdb node status --ranges --format=tsv > "$EV/run${RUN}_node_status_after.tsv" ;;
  partition)          # FT-1: one node cut off from the network (minority side), then healed
    start_load 60 ${HR:-10} ${BR:-20}; T0=$(date +%s)
    at 20; note "FAULT network disconnect crdb3"; docker network disconnect ticketrace_tr-net ticketrace-crdb3-1
    at 40; note "RECOVER network connect crdb3"; docker network connect ticketrace_tr-net ticketrace-crdb3-1
    finish; sleep 15; crdb node status --ranges --format=tsv > "$EV/run${RUN}_node_status_after.tsv" ;;
  replica-kill)       # FT-4, AVL-3: kill one replica of order-service and of inventory-service
    start_load 60 ${HR:-10} ${BR:-20}; T0=$(date +%s)
    at 15; note "FAULT docker kill order-service-1"; docker kill ticketrace-order-service-1 >/dev/null
    at 30; note "FAULT docker kill inventory-service-1"; docker kill ticketrace-inventory-service-1 >/dev/null
    at 45; note "RECOVER start both"; docker start ticketrace-order-service-1 ticketrace-inventory-service-1 >/dev/null
    finish ;;
  restart-times)      # AVL-3: how long NGINX and the single broker need to come back
    for c in ticketrace-nginx-1 ticketrace-rabbitmq-1; do
      s=$(date +%s.%N); docker restart "$c" >/dev/null; healthy "$c"; e=$(date +%s.%N)
      note "RESTART $c healthy after $(python -c "print(round($e-$s,2))") s"
    done ;;
  rolling)            # AVL-4: restart every DB node and every service instance, one at a time
    start_load 200 ${HR:-10} ${BR:-20}; T0=$(date +%s); sleep 10
    for c in ticketrace-crdb1-1 ticketrace-crdb2-1 ticketrace-crdb3-1 ticketrace-order-service-1 ticketrace-order-service-2 \
             ticketrace-inventory-service-1 ticketrace-inventory-service-2 ticketrace-payment-service-1 ticketrace-payment-service-2; do
      note "RESTART $c"; docker restart "$c" >/dev/null; healthy "$c"; note "  $c healthy"; sleep 8
    done
    finish ;;
  scale)              # SCL-1: scale the stateless tiers 1 -> 3 by configuration only, under load
    docker compose up -d --scale order-service=1 --scale inventory-service=1 --no-recreate --wait >/dev/null 2>&1
    note "baseline: 1 order-service, 1 inventory-service"
    start_load 60 ${HR:-10} ${BR:-20}; T0=$(date +%s)
    at 15; note "SCALE to 3 + 3"; docker compose up -d --scale order-service=3 --scale inventory-service=3 --no-recreate --wait >/dev/null 2>&1
    note "scaled: $(docker compose ps -q order-service | wc -l) order-service, $(docker compose ps -q inventory-service | wc -l) inventory-service"
    finish
    docker compose logs nginx --since 2m 2>/dev/null | grep -o '"upstream":"[0-9.:]*"' | sort | uniq -c > "$EV/run${RUN}_upstreams.txt"
    docker compose up -d --scale order-service=2 --scale inventory-service=2 --wait >/dev/null 2>&1; note "restored to 2 + 2" ;;
  add-node)           # SCL-3: a 4th CockroachDB node joins under load, no application change
    start_load 60 ${HR:-10} ${BR:-20}; T0=$(date +%s)
    at 15; note "START crdb4"; docker compose --profile scale up -d crdb4 >/dev/null 2>&1
    finish; sleep 30
    crdb node status --ranges --format=tsv > "$EV/run${RUN}_node_status_with_crdb4.tsv"
    note "decommission node 4 (restore 3-node baseline)"
    id=$(crdb node status --format=tsv | awk -F'\t' '$2 ~ /crdb4/ {print $1}')
    crdb node decommission "$id" --wait=all >> "$LOG" 2>&1 || true
    docker compose --profile scale stop crdb4 >/dev/null 2>&1; docker compose --profile scale rm -f crdb4 >/dev/null 2>&1
    note "crdb4 decommissioned and removed" ;;
  crash-publish)      # FT-6 / F-07: a replica crashes after commit but before publishing its outbox rows
    note "start an extra inventory consumer with CRASH_AT=after_commit_before_publish"
    docker compose run -d --name crashy -e CRASH_AT=after_commit_before_publish inventory-service >/dev/null
    start_load 30 ${HR:-10} 0; T0=$(date +%s); finish
    note "crashy container state: $(docker inspect -f '{{.State.Status}} exit={{.State.ExitCode}}' crashy)"
    docker logs crashy 2>&1 | grep -m1 "crash point" >> "$LOG" || true
    docker rm -f crashy >/dev/null ;;
  crash-ack)          # F-09: a replica crashes after commit but before ACK -> redelivery -> inbox skips it
    docker compose run -d --name crashy -e CRASH_AT=after_commit_before_ack inventory-service >/dev/null
    start_load 30 ${HR:-10} 0; T0=$(date +%s); finish
    note "crashy container state: $(docker inspect -f '{{.State.Status}} exit={{.State.ExitCode}}' crashy)"
    for i in 1 2; do docker exec ticketrace-inventory-service-$i python -c "import urllib.request;print(''.join(l for l in urllib.request.urlopen('http://localhost:8000/metrics/').read().decode().splitlines(True) if l.startswith('tr_inbox_duplicates_total')))" >> "$LOG"; done
    docker rm -f crashy >/dev/null ;;
  *) echo "unknown experiment $EXP"; exit 2 ;;
esac
note "done"
