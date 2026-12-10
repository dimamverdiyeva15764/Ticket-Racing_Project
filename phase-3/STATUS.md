# Status — Phase 2 full-stack and payment (6 Dec 2026)

**State:**

- All backend changes are **uncommitted** on branch `feature/fr05-payment` in `Hub\TicketRace`.
- The frontend is a new folder, `Hub\TicketRace_Web`, which is not under git.
- Nothing has been pushed.

## Completed

### Payment Service (FR-05), completing the existing service

There is no competing service.

- **The purchase saga is fully wired:**
  - Main path: HELD → LOCKING (seat → PAYING) → AUTHORISING (provider) → CONFIRMING (seat → SOLD) → COMPLETED.
  - Compensation: decline → release; timeout → void → release; confirm failure → void → release; operator parking in NEEDS_ATTENTION, which keeps retrying.
- **Payment creation, tracking and persistence:**
  - The flow is T1 (record PENDING) → provider call *outside* any transaction → T2 (conditional update plus an outbox reply).
  - Statuses: PENDING, AUTHORISED, DECLINED, UNKNOWN, VOIDED.
  - Each payment records the owner, method and last error.
- **Idempotency:**
  - The payment key is the order_id, at the provider and in the DB.
  - The Idempotency-Key header is required.
  - Duplicate or concurrent confirms charge once.
  - Switching the card mid-payment is refused.
- **Resilience:**
  - A circuit breaker with a single half-open trial.
  - A bounded number of in-flight provider calls.
  - Status lookup after an unclear failure.
  - Clean shutdown.
  - Prometheus counters for payments and the circuit state.
- **Security:**
  - Only tokenized test methods are accepted; card numbers are rejected (422).
  - The price is taken server-side from the section.
  - Owner checks (403).
  - `/metrics` and `/health` are no longer exposed through the gateway.
- **New API:** `POST /orders/{id}/confirm`, `GET /orders`, `GET /payments`, `GET /events/{id}`. Events now carry a description, category and image.
- **Migrations:** 3 additive ones (no drops).
- **Contracts updated:** OpenAPI, CONFIG, MESSAGES.

### Frontend (`Hub\TicketRace_Web`)

React 19, Vite 8, TypeScript, plain CSS, responsive.

- **Pages:**
  - home;
  - discovery with category, search and date filters;
  - event details with a live seat map and quantity;
  - checkout with a hold countdown and payment states (processing / approved / declined / still processing);
  - sign in / register;
  - account (My bookings, booking details, payment history);
  - organizer console (publish an event, sales and revenue).
- **API client:** one centralized client with JWT, Idempotency-Key handling, typed errors and polling for 202 PAYING. It makes **real API calls only**: no mock data, no faked success.
- **Unsupported features** are labelled as such in the UI (see Remaining issues).

### Tests and evidence

- 62/62 automated tests pass: 18 new, 1 changed.
- Full browser journey verified.
- Outage scenario verified.

Details are in [TEST_RESULTS.md](TEST_RESULTS.md).

## Agents used

| Agent | Role |
|---|---|
| general-purpose (frontend) | Built `TicketRace_Web` against `API_CONTRACT.md` (its own folder, so no file overlap with the backend) |
| ecc:fastapi-reviewer | Reviewed the services: found the provider error mapping and shutdown-order issues |
| ecc:silent-failure-hunter | Reviewed the saga and payment handler: found the NEEDS_ATTENTION dead end, a stale reply parking a saga, a void overwriting a decline, and unbounded tasks |
| ecc:security-reviewer | Reviewed auth, the gateway and payment input: found `/metrics` public and a silent payment-method switch |
| ecc:react-reviewer | Reviewed the frontend: found a late 401 logging out a new session, a poll aborting on a network blip, the idempotency key per method, and a misleading toast |

The main session wrote the backend, migrations, tests and docs. It verified every agent finding before fixing it.

## Remaining issues (known, not fixed)

### Security / production readiness

- Anyone can self-register as **organizer**. There is no admin approval and no admin role.
- **No rate limiting** on `/auth/login` or `/orders`.
- An empty `JWT_SECRET` is not rejected at startup. `tasks.ps1 init` always generates one.
- The gateway serves **plain HTTP** and is bound to all interfaces. There is no TLS.
- The frontend keeps the JWT in `localStorage`. An httpOnly cookie would be safer.
- `GET /events` exposes `created_by` (an organizer's username).

### Scalability

- `GET /events` aggregates seat counts for all events on every call. There is no pagination and no follower reads.
- `GET /orders` and `GET /payments` return the latest 100 rows, with no pagination.

### Saga / payment operations

- The CONFIRMING step retries forever (it is the point of no return). There is no alert when it is stuck.
- A saga that keeps failing in NEEDS_ATTENTION is retried every 60 s. There is no operator UI or dead-letter view for parked sagas.
- There is no payment-side sweeper for rows stuck in PENDING. They are only resolved when the orchestrator resends.
- **Refunds are not implemented.** A sold seat cannot be cancelled or refunded; only void-before-capture exists. The UI says so.
- Payments are **simulated** by `payment-provider-mock`. Connecting a real provider needs approval.

### Deployment

On an *existing* cluster, migrations must be applied before the new service images start. A fresh `reset` + `up` does this automatically.

### Frontend (minor)

- There is no toast when a hold expires while the user is elsewhere in the app.
- The countdown uses the client clock, so clock skew is not corrected.
- Some duplicated aria labels.
- One frame of stale data when switching between event pages.
- Reservation idempotency keys are lost if the user navigates away mid-request. The server-side hold is still idempotent per key, so the worst case is an extra hold that expires.

### Process

- Per `CLAUDE.local.md`, committing tracked files also means the `v0.2-phase2-baseline` tag and a package rebuild. Neither has been done yet: they are waiting for approval.
- `docs/requirements` / `REQUIREMENT_STATUS.md` have not been updated for FR-05.
