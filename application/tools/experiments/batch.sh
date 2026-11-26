#!/usr/bin/env bash
# Runs fault experiments, each on a FRESHLY RESET cluster (procedure: clean start per run).
#   bash tools/experiments/batch.sh "node-kill 5" "partition 1" ...
set -u
cd "$(dirname "$0")/../.."
#   specs: "<fault experiment> <run>" (faults.sh) | "perf <run.py args>" | "clean-start <run>" (MNT-1)
export MSYS_NO_PATHCONV=1
for spec in "$@"; do
  docker compose --profile scale --profile tools down -v --remove-orphans >/dev/null 2>&1
  s=$(date +%s); docker compose up -d --wait --wait-timeout 600 >/dev/null 2>&1; e=$(date +%s)
  echo "=== $spec (fresh cluster, ready in $((e - s)) s) $(date -u +%H:%M:%S)"
  case "$spec" in
    clean-start*) mkdir -p ../phase-2/evidence/experiments/clean-start
      echo "{\"run\": ${spec#clean-start }, \"seconds_until_all_healthy\": $((e - s)), \"containers\": $(docker compose ps -q | wc -l)}"         > "../phase-2/evidence/experiments/clean-start/run${spec#clean-start }_summary.json" ;;
    perf*) docker compose --profile tools run --rm tests python -m tools.experiments.run ${spec#perf } 2>&1              | grep -E '"(p95|p99|throughput_ratio_10_vs_1|seats_released)"' | head -4 ;;
    *) bash tools/experiments/faults.sh $spec 2>&1 | grep -E "FAULT|RECOVER|RESTART|SCALE|START|crashy|done" ;;
  esac
done
echo "=== BATCH COMPLETE $(date -u +%H:%M:%S)"
