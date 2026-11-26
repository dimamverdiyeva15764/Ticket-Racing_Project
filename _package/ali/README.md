# Ali Pashayev – data layer and seat engine

**You own:** the CockroachDB cluster and schema, the transaction helper `run_txn`, and inventory-service – the only component that decides who owns a seat. Full list: `MY_FILES.txt`.

## Beginner explanation
CockroachDB keeps every piece of data on 3 nodes and writes only when 2 agree, so one node can die. A seat is taken by ONE conditional update ("set HELD if still AVAILABLE"); the database lets only one of two simultaneous buyers succeed. If CockroachDB asks a transaction to retry (code 40001) we simply run it again.

## Your files explained
| File | What it does |
|---|---|
| `application/database/init/init.sh` | initialises the 3-node cluster once, creates the three databases, applies each migration exactly once. |
| `application/database/migrations/*/001_init.sql` | the schema of `orders_db`, `inventory_db` and `payments_db` (idempotent, verified twice). |
| `application/libs/trcommon/db.py` | `run_txn`: serializable transaction; 40001 → retry with backoff; 40003 or a connection lost during COMMIT → OutcomeUnknown (never re-executed); timeout → 503; connection lost before COMMIT → retry. |
| `application/services/inventory_service/catalog.py` | publish an event (event, sections and seats in one transaction) and split one range per section; browse; seat map. |
| `application/services/inventory_service/seats.py` | the seat engine: reserve (idempotent by order id, conditional UPDATE), release (owner only). |
| `application/services/inventory_service/sweeper.py` | frees expired holds every 5 s and emits HoldExpired. |
| `application/tools/audit.py` | cross-database double-sale audit used after every experiment. |
| `application/tests/integration/test_seat_engine.py`, `test_db_txn.py` | 200 parallel holds → 1 winner; no lost update; rollback atomicity; timeouts; sweeper. |

## Requirements and evidence you present
FR-02, FR-03, FR-04 (seat engine), FR-06 (expiry) · SAF-1, LIV-1, LIV-4, SCL-3, MNT-3, FT-3 (database part) – and SCL-2 (**not met**: ratio 4.3 and 3.8, but 2.1 in the third run). Evidence: `phase-2/evidence/tests/`, `phase-2/evidence/experiments/{contention,expiry,add-node}/`.

## Likely instructor questions
* *Where is Raft?* One Raft group per range; we split the seats table so that each (event, section) is its own range with its own leader and leaseholder.
* *What are 40001 and 40003?* A serialization conflict (retry the whole transaction) and an ambiguous commit (read by key before deciding).
* *Why can the seat map show AVAILABLE for a HELD row?* An expired hold is free by definition; the hold statement treats it as free even before the sweeper runs.

## Run and test your components

```powershell
cd application
.\tasks.ps1 up
.\tasks.ps1 test
docker compose --profile tools run --rm tests pytest -q tests/integration/test_seat_engine.py tests/integration/test_db_txn.py
```

## Git

```bash
git switch -c phase2/ali-review v0.2-phase2-baseline
# edit ONLY files listed in MY_FILES.txt, then
git commit -m "review(data): <what you checked or changed> (<requirement IDs>)"
git push -u origin phase2/ali-review     # pull request into main, reviewer: Vusat
```

## My contribution (fill in truthfully)

The code in this package was implemented with AI assistance (Claude) as part of the Phase 2 baseline.
* What I reviewed and now understand: …
* What I ran and tested myself (commands, results): …
* What I changed or improved (commits): …
