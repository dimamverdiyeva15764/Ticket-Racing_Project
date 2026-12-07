# Vusat Ahmadzada – Phase 3 (continuation of the Phase 2 package) (Saga orchestration and payment)

**Area (from Phase 2 ownership):** Saga orchestrator, payment-service and provider mock, metrics, failure handling.

This area holds the core of Phase 3: **FR-05 "Confirm a held seat: authorise payment"**, the first item of the team's Phase 3 plan.

## Phase 3 changes in this area

**Modified**

- `order_service/saga.py`: the full purchase saga as designed in `SAGA.md`:
  - main path: HELD → LOCKING → AUTHORISING → CONFIRMING → COMPLETED;
  - compensation: a decline releases the seat; a timeout voids the payment, then releases the seat; a confirm failure voids, then releases;
  - CONFIRMING never gives up (it is the point of no return);
  - NEEDS_ATTENTION keeps retrying every 60 s and accepts late replies;
  - stale replies are ignored.
- `payment_service/main.py`, `__init__.py`: the real service replaces the `NOT_IMPLEMENTED` stub, adds `GET /payments`, and shuts down cleanly.
- `payment_provider_mock/main.py`: accepts `payment_method`; `pm_card_declined` is declined.
- `libs/trcommon/metrics.py`: `PAYMENTS{operation,result}` counter and `CIRCUIT_STATE` gauge.

**New**

- `payment_service/payments.py`:
  - T1 records the payment as PENDING inside the consumer transaction;
  - the provider call happens **outside** any transaction;
  - T2 stores the result with a conditional UPDATE and writes the reply to the outbox;
  - a repeated command gets the same answer;
  - the number of provider calls in flight is bounded.
- `payment_service/provider.py`:
  - HTTP client with a circuit breaker (single half-open trial);
  - status lookup after an unclear failure;
  - void is always attempted;
  - the payment key is the order_id, so the provider charges at most once.
- `tests/e2e/test_e2e_payment.py`: 7 end-to-end tests of FR-05:
  - pay and sell;
  - decline releases the seat;
  - duplicate or concurrent confirms charge once;
  - confirm rules;
  - 20 buyers on 10 seats;
  - provider outage is compensated;
  - an expired hold cannot be paid.
- `tests/unit/test_unit_payment.py`: 10 unit tests of the provider client and circuit breaker.

These two tests sit under `tests/e2e/` and `tests/unit/`, which `build_packages.py` gives to Dilara. Task_Distribution.docx §3.2 says *"an end-to-end test is owned by the student whose feature it checks"*, so they are assigned here (FR-05).

**Dependencies in `_package/dependencies/` (Ali's, Dilara's or Habib's area):** `seats.py` (lock and confirm handlers), `orders_api.py` (confirm endpoint), `MESSAGES.md`, `CONFIG.md`, the payment and order migrations (`payments/001_init.sql`, `payments/002_payment_owner.sql`, `orders/002_payment_method.sql`), `docker-compose.yml`, `outbox.py`, `consumer.py`, `runtime.py`, `db.py`, `tests/conftest.py`, `pytest.ini`. The full list with owners is in `DEPENDENCIES.md`. Task_Distribution.docx §3.2 gives each student the service block of their own containers; the `payment-service` block change (`PAYMENT_PROVIDER_URL`) is in Vusat's block of Habib's file.

**Phase 2 foundation:** every file tagged `[P2-UNCHANGED]` in `_package/MY_FILES.txt` (the student's Phase 2 work, carried forward unchanged and byte-identical to the Phase 2 baseline `main`). Files from other students' areas are in `_package/dependencies/`.

## How this package is organised (same format as the Phase 2 team package)

| Location | Meaning |
|---|---|
| `<Name>/<original paths>` | Every file of the Phase 3 project tree that this student owns, at its original repository path. It is the student's Phase 2 folder carried forward, with the Phase 3 changes applied |
| `_package/MY_FILES.txt` | Each owned file tagged `[P3-NEW]`, `[P3-MODIFIED]` or `[P2-UNCHANGED]` |
| `_package/phase3_diffs/` | For each `[P3-MODIFIED]` file, the exact change against the Phase 2 baseline (`git diff main`) |
| `_package/dependencies/` | Copies of other students' files this area needs, listed in `DEPENDENCIES.md`. **Not** this student's work |
| `OWNERSHIP.csv` (ZIP root) | Owner and Phase 3 status of every file in the project; the four packages together hold every file exactly once |
| `TASK_DISTRIBUTION.md`, `INTEGRATION_GUIDE.md` (ZIP root) | The Phase 2 team documents, unchanged |

To rebuild the whole project:

1. Extract the four ZIPs.
2. Copy the four `<Name>/` folders into one directory, leaving out `_package/` and, from Habib's folder, `phase-3/` and `TicketRace_Web/`.

This gives exactly the 379 files of the Phase 3 repository tree, as with the Phase 2 packages. `phase-3/` (docs, run guide, test evidence) and `TicketRace_Web/` (frontend) are new Phase 3 material outside the repository. Add them next to it if wanted.

## Basis of the ownership (read this first)

- **No official Phase 3 report, assignment or task-distribution document exists** in `Hub` or the repository. `phase-2/BACKLOG.md` says the remaining work is *"Not assigned to anyone yet"*.
- The Phase 2 speeches (slide 27) give only the Phase 3 **plan**: FR-05 payment first, then admission control, retry queues and performance.
- Phase 3 is therefore treated as the **continuation of each student's Phase 2 layer**. Ownership follows the team's own Phase 2 rules in `team-distribution/build_packages.py`, with one change from `INFT6000_Phase2_Group4_TicketRace_Task_Distribution.docx` §3.2: *"an end-to-end test is owned by the student whose feature it checks"*. As a result, the FR-05 payment tests belong to Vusat.
- **The team should confirm this split.**

## Authorship evidence

- GitHub (`dimamverdiyeva15764/Ticket-Racing_Project`, cloned 6 Dec 2026) contains only the Phase 2 baseline. Its payment-service is still the `NOT_IMPLEMENTED` stub.
- The Phase 3 changes are **uncommitted** on branch `feature/fr05-payment` in Habib's local workspace, produced with AI assistance (Claude), like the Phase 2 baseline.
- **No commit attributes any Phase 3 change to an individual student.** This package shows the student's *area*, not proof of personal authorship.

## Run and test

```powershell
cd application
.\tasks.ps1 up
.\tasks.ps1 test
```

The full step-by-step guide is `phase-3/RUN_LOCALLY.md` in Habib's package. The test result of the packaged Phase 3 tree is in `phase-3/evidence/pytest_output_phase3_final.txt`.
