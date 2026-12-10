# Habib Hasanov – Phase 3 (continuation of the Phase 2 package) (messaging, configuration, deployment, integration)

**Area (from Phase 2 ownership):** reliable messaging library, RabbitMQ, configuration, Docker Compose, test infrastructure, integration and reporting. The ownership rules also give Habib every file not matched by another rule.

## Phase 3 changes in this area

**Modified**

- `docker-compose.yml`: payment-service gets `PAYMENT_PROVIDER_URL`; NGINX now waits for a healthy payment-service. Habib owns the file, but under Task_Distribution.docx §3.2 the service blocks belong to their container owners: the payment-service block is Vusat's and the nginx block is Dilara's.
- `.env.example`: optional payment settings (`PAYMENT_PROVIDER_TIMEOUT_S`, circuit breaker, `PAYMENT_MAX_CONCURRENCY`). It contains no secrets.
- `contracts/CONFIG.md`: the new `PAYMENT_*` variables.
- `contracts/MESSAGES.md`: payment and seat-lock messages marked as implemented.

**New: frontend `TicketRace_Web/`** (outside the repository; placed in this package) (React 19, Vite, TypeScript)

- **Pages:** home, discovery with filters, event details with a live seat map, checkout with payment states, account (bookings, booking details, payment history), organizer console.
- **API client:** one centralized client that makes real API calls only.
- **Ownership:** no document assigns the frontend to anyone. It is placed here because the ownership rules give Habib all unmatched files, and because it was built in Habib's workspace. **The team should confirm this.**
- `node_modules/` and `dist/` are excluded; run `npm install` to restore dependencies.
- In this copy, `scripts/seed.mjs` has its built-in demo password removed: set `DEMO_PASSWORD` before running it. The README and `RUN_LOCALLY.md` wording was adjusted to match.

**New: Phase 3 docs and evidence `phase-3/`** (continues the `phase-2/` folder; source `Hub\TicketRace_FullStack`)

- `README.md`, `RUN_LOCALLY.md` (step-by-step local run guide), `ARCHITECTURE.md`, `TEST_RESULTS.md`, `STATUS.md` (remaining issues).
- `evidence/pytest_output.txt`: the 62-passed run from 6 Dec; `evidence/pytest_output_phase3_final.txt`: the run against the packaged Phase 3 tree.

**Dependencies in `_package/dependencies/` (Dilara's area):** `openapi.yaml`, `nginx.conf` (the frontend uses these routes). The full list with owners is in `DEPENDENCIES.md`.

**Phase 2 foundation:** every file tagged `[P2-UNCHANGED]` in `_package/MY_FILES.txt` (the student's Phase 2 work, carried forward unchanged and byte-identical to the Phase 2 baseline `main`). Files from other students' areas are in `_package/dependencies/`.

**Note:** the messaging library itself (outbox, inbox, consumer) did **not** change in Phase 3. The payment flow reuses it unchanged.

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
