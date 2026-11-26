# Vusat Ahmadzada – Saga orchestration, failure handling and fault injection

**You own:** the Saga orchestrator (bonus B1), the payment-service and provider stubs, metrics and crash points, and all fault-injection experiments (bonus B2). Full list: `MY_FILES.txt`.

## Beginner explanation
A purchase is a multi-step process across services; the Saga is its to-do list, stored in the database. If the answer to a step does not arrive, the recovery loop re-sends it; if it keeps failing, a compensating step undoes the earlier one (for example, release the seat). Because the list lives in the database, any copy of order-service can continue it after a crash.

## Your files explained
| File | What it does |
|---|---|
| `application/services/order_service/saga.py` | states RESERVING, HELD, RELEASING, CANCELLED, REJECTED, EXPIRED, NEEDS_ATTENTION; one transaction per transition; ignores late or wrong-state replies; compensates a late SeatReserved; `recovery_loop` (resend with backoff, give up → compensate, expire). |
| `application/services/order_service/main.py` | wiring: consumers, recovery loop, `tr.notify` broadcast. |
| `application/services/payment_service/main.py`, `payment_provider_mock/main.py` | stubs per contract (the payment step is backlog FR-05). |
| `application/libs/trcommon/metrics.py`, `crash.py` | Prometheus metrics; `CRASH_AT` crash points for experiments. |
| `application/monitoring/prometheus.yml` | scrapes services, RabbitMQ and CockroachDB. |
| `application/tools/experiments/faults.sh`, `batch.sh`, `summarize.py` | node kill, partition, two nodes down, replica kill, rolling restart, crash points; fresh cluster per run; requirement verdicts. |

## Requirements and evidence you present
FR-06 (release and expiry flow) · AVL-1, FT-1 (node crash, partition, two nodes down), FT-2, FT-4, AVL-4. Evidence: `phase-2/evidence/experiments/{node-kill,partition,two-down,replica-kill,rolling}/`, `experiments/SUMMARY.md`.

## Likely instructor questions
* *Saga or 2PC?* The payment provider cannot take part in prepare/commit, and 2PC blocks if the coordinator fails; a Saga uses local transactions plus compensations.
* *Orchestrator crash?* State and timers are rows; the other replica's recovery loop continues.
* *Is a compensation a rollback?* No – it is a new business operation that reverses the meaning of an earlier committed one.

## Run and test your components

```powershell
cd application
.\tasks.ps1 up
.\tasks.ps1 test
bash tools/experiments/batch.sh "node-kill 10"      # one fault experiment on a fresh cluster
```

## Git

```bash
git switch -c phase2/vusat-review v0.2-phase2-baseline
# edit ONLY files listed in MY_FILES.txt, then
git commit -m "review(saga): <what you checked or changed> (<requirement IDs>)"
git push -u origin phase2/vusat-review     # pull request into main, reviewer: Ali
```

## My contribution (fill in truthfully)

The code in this package was implemented with AI assistance (Claude) as part of the Phase 2 baseline.
* What I reviewed and now understand: …
* What I ran and tested myself (commands, results): …
* What I changed or improved (commits): …
