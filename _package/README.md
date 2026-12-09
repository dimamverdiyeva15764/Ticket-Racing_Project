# Dilara Imamverdiyeva – Phase 3 (continuation of the Phase 2 package) (API layer)

**Area (from Phase 2 ownership):** API layer: order endpoints, idempotency, NGINX gateway, OpenAPI contract, end-to-end and unit tests.

## Phase 3 changes in this area

**Modified**

- `order_service/orders_api.py`:
  - New `POST /orders/{id}/confirm`, which pays for a held order. It requires an Idempotency-Key and the order's owner (403 otherwise). It accepts only tokenized test methods (`pm_card_*`, 422 otherwise). It returns 409 `PAYMENT_METHOD_MISMATCH` or `NOT_CONFIRMABLE` where those apply, and 200 with the final state or 202 `PAYING`.
  - New `GET /orders` (the buyer's own orders).
  - Order responses now include `amount_cents`, `payment_method` and timestamps.
- `order_service/waiters.py`: `order_dict()` and `list_orders()`; new order columns.
- `gateway/nginx.conf`:
  - new `payment_service` upstream and `/payments` route;
  - `/events/{id}` route;
  - `/metrics` and `/health` return 404 (internal endpoints are no longer public).
- `contracts/openapi.yaml`: confirm, `/payments`, `GET /orders`, `/events/{id}` and the new schemas.
- `tests/e2e/test_e2e_flows.py`: removed `test_confirm_is_backlog`, because confirm is now implemented.

**New:** none. The payment tests `test_e2e_payment.py` and `test_unit_payment.py` sit in Dilara's test folders under the script rules, but they check FR-05. Task_Distribution.docx §3.2 gives an end-to-end test to the owner of the feature it checks, so they are owned by Vusat and included here as shared.

**Dependencies in `_package/dependencies/` (Vusat's or Habib's area):** `saga.py`, `order_service/main.py`, `payments.py`, `provider.py`, `MESSAGES.md`, `test_e2e_payment.py`, `test_unit_payment.py`, `tests/conftest.py`, `tests/__init__.py`, `pytest.ini`. The full list with owners is in `DEPENDENCIES.md`. The confirm endpoint starts the saga, these files show what happens after it, and the tests check the endpoint (e.g. the 422 / 400 / 403 / 401 / 409 confirm rules).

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
