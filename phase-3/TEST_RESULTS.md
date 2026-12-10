# Test results — Phase 2 full-stack and payment (6 Dec 2026)

Everything below was **executed and observed** against the real running stack. Nothing was mocked except the external payment provider, which is the system's documented stand-in.

## 1. Automated suite: 62 passed, 0 failed

Command: `.\tasks.ps1 test` (pytest in the `tests` container on the compose network).

Full verbose output: [evidence/pytest_output.txt](evidence/pytest_output.txt). It ends with `62 passed, 1 warning in 51.74s`.

| File | Passed | Covers |
|---|---|---|
| tests/unit/test_unit_core.py | 11 | Existing core units |
| tests/unit/test_unit_payment.py | 10 | **New.** Circuit breaker (open, single half-open trial, the status lookup does not reset it), provider outcomes, 4xx and bad JSON mapped to "unavailable", void still attempted while the circuit is open |
| tests/integration/test_db_txn.py | 3 | Transaction retries |
| tests/integration/test_messaging.py | 8 | Outbox, inbox, DLQ |
| tests/integration/test_seat_engine.py | 10 | **New test:** lock → confirm → release for payment (HELD→PAYING→SOLD; a SOLD seat is never released). Updated assertion for ConfirmSeat on a non-paying seat |
| tests/e2e/test_e2e_flows.py | 13 | Existing journeys (register/login, publish, hold, release, roles, 50-buyer race) |
| tests/e2e/test_e2e_payment.py | 7 | **New.** See below |

New end-to-end payment tests (all through NGINX, with database checks):

1. **Confirm pays and sells the seat.** Order CONFIRMED, amount comes from the server-side price, seat SOLD, one AUTHORISED payment row, `/payments` lists it, and the event counts update. The sold seat cannot be held again (409).
2. **Declined payment releases the seat.** Order CANCELLED with reason PAYMENT_DECLINED, seat AVAILABLE, payment DECLINED. Another buyer can then hold the seat.
3. **Duplicate and concurrent confirms charge once.**
   - 10 parallel confirms produce one saga start and one payment row, and the provider shows AUTHORISED.
   - A late retry returns the same CONFIRMED result.
   - Switching the card afterwards gets 409 PAYMENT_METHOD_MISMATCH.
4. **Confirm rules.**
   - A card number instead of a token gets 422.
   - A missing Idempotency-Key gets 400.
   - Another buyer gets 403; no token gets 401.
   - Confirming after a release gets 409 NOT_CONFIRMABLE.
5. **20 buyers, 10 seats, paying concurrently.** 10 holds win and 10 get 409. All 10 orders end CONFIRMED with 10 distinct seats, and the section shows sold=10, available=0, held=0.
6. **Provider outage is compensated.** The provider fails 100 % of calls. Confirm returns 202 PAYING. The saga retries with the same payment key, then voids the payment and releases the seat: the order ends CANCELLED with PAYMENT_TIMEOUT, the provider and DB both show VOIDED, and the seat is AVAILABLE.
7. **Expired hold cannot be paid.** The order ends EXPIRED (or 409), and no payment row is ever created.

Before the changes, the existing suite was run (59 passed after the first implementation pass). It was re-run after every round of review fixes. The final run is the one above.

The frontend production build (`npm run build`, which runs `tsc -b` and `vite build`) passes with no type errors.

## 2. Browser end-to-end journey (built-in browser, real backend)

Run on http://127.0.0.1:5173 against the gateway, on a freshly reset cluster:

| Step | Observed |
|---|---|
| Register / sign in as buyer | Session created; header shows the user |
| Home and discovery | Events listed with live "N of M left" counts (filters are client-side over `/events`) |
| Event details | Section prices and the live seat map (available / held / sold) |
| Hold 2 seats | Checkout page with the 120 s countdown |
| Pay with `pm_card_visa` | "You're going!" confirmation |
| Database check | orders CONFIRMED; payments AUTHORISED, amount 6500; seats SOLD; saga_log shows HELD→LOCKING→AUTHORISING→CONFIRMING→COMPLETED |
| Hold + pay with `pm_card_declined` | "Your card was declined — the seats were released"; the seats became available again on the map |
| Account → My bookings / Booking details / Payment history | Both orders and both payments shown, from `/orders` and `/payments` |
| Sign in as organizer | Organizer console: revenue $130, 2 of 530 seats sold |

## 3. Failure scenario run by hand: payment service down

1. Ran `docker compose stop payment-service`, then confirmed an order. The API returned **202 PAYING**, and the saga was in AUTHORISING, attempt 2.
2. Ran `docker compose start payment-service`. The saga resent the command with the same payment key, and the order ended **CONFIRMED** with exactly one payment.

## 4. Gateway hardening check

- `GET /metrics` and `/health` through the gateway return **404**: internal endpoints are no longer public.
- `/nginx-health` returns 200.
- Prometheus still scrapes the services directly on the internal network.

## 5. Final state

After testing, the cluster was reset (`down -v`, approved by the user). It was then re-seeded with `node scripts/seed.mjs`: 2 demo accounts and 6 events, all seats available.

The home page was checked again in the browser after the reseed.
