# TicketRace — full-stack architecture (Phase 2 + FR-05 payment + web frontend)

## Components

```
 Browser ──► TicketRace_Web (React/Vite, :5173 dev / :4173 preview)
                │  /api/*  (proxy, prefix stripped)
                ▼
            NGINX gateway :8080  ── /auth, /orders ──► order-service ×2   (orders_db)   Saga orchestrator
                                 ── /events        ──► inventory-service ×2 (inventory_db) seat engine
                                 ── /payments      ──► payment-service ×2  (payments_db)  payment step
                                 ── /metrics, /health ─► 404 (internal only)
            order/inventory/payment ◄──► RabbitMQ (quorum queues, outbox + inbox, DLQ)
            payment-service ──HTTP──► payment-provider-mock :9000 (internal only)
            all services ──► CockroachDB 3 nodes (SERIALIZABLE, Raft, RF 3)
            Prometheus :9090 scrapes every service's /metrics directly
```

- The frontend talks **only** to the gateway. It never reaches a service, the broker, the database or
  the provider directly. All business rules (availability, prices, ownership, payment) are enforced by
  the backend. The frontend shows what the backend answers.
- Each service owns its database (AD-02). Cross-service work goes through messages, never shared tables.

## Purchase Saga (orchestrated by order-service), as in `TicketRace/docs/design/SAGA.md`

```
POST /orders           RESERVING ──SeatReserved──► HELD ──(buyer) POST /orders/{id}/confirm──► LOCKING
                           └─SeatUnavailable─► REJECTED                         │
                                                                         SeatLocked{amount}
                                                                                ▼
     COMPLETED ◄──SeatConfirmed── CONFIRMING ◄──PaymentAuthorised── AUTHORISING
     (order CONFIRMED,             │ ConfirmFailed                    │ PaymentDeclined ──► RELEASING ──SeatReleased──► CANCELLED
      seat SOLD)                   ▼                                  │ PaymentUnknown / no reply → resend (same payment key)
                               VOIDING ──PaymentVoided──► RELEASING   │ max attempts ──► VOIDING
     LOCKING ──SeatLockFailed(HOLD_EXPIRED)──► EXPIRED     VOIDING/RELEASING exhausted ──► NEEDS_ATTENTION (order UNDER_REVIEW)
```

| Step | Participant | Local transaction | Compensation |
|---|---|---|---|
| Lock | inventory | seat `HELD → PAYING` if this order holds it and the hold has not expired; reply carries the **price from `sections`** | `ReleaseSeat` (HELD/PAYING → AVAILABLE) |
| Authorise | payment | T1: payment row `PENDING` (key = order_id). Provider call **outside any transaction**. T2: `AUTHORISED`/`DECLINED`/`UNKNOWN` + reply via outbox | `VoidPayment` (final at the provider) |
| Confirm | inventory | seat `PAYING → SOLD` for this order | none, point of no return (retried, never compensated on timeout) |

### Why this is correct in a distributed setting

| Concern | Mechanism |
|---|---|
| Idempotency (client) | `Idempotency-Key` on writes. Confirm only moves a saga in state `HELD`, so repeats return the current state. |
| Idempotency (messages) | Inbox table (message_id PK) per consumer. Commands are idempotent by `order_id` (seat hold token) and payment key. |
| No double charge | Payment key = order_id. `payments` PK on the key. The provider returns the first result for a repeated key. A void is final (a later authorisation is DECLINED). |
| No double sale | Conditional `UPDATE` on the seat row under SERIALIZABLE. A PAYING seat cannot be taken or swept. |
| Price integrity | Amount comes from inventory's `sections.price_cents` in `SeatLocked`. The client never sends an amount. |
| Crash safety | Saga state, timers (`next_action_at`) and outgoing commands are rows. The recovery loop in each replica resends or compensates. |
| Provider failure | Timeout 3 s, then a status lookup by key, then `PaymentUnknown`. The saga retries with backoff, then voids and releases. A circuit breaker opens after 5 consecutive failures. |
| Service down | Messages wait in quorum queues. The saga resends after `SAGA_STEP_TIMEOUT_S`. Verified: payment-service stopped mid-checkout, order stayed `PAYING`, completed `CONFIRMED` after restart. |
| Payment data | Only test tokens (`pm_card_visa`, `pm_card_mastercard`, `pm_card_declined`) are accepted (422 otherwise). No card numbers are ever accepted or stored. |

## Frontend structure (`TicketRace_Web/src`)

- `api/client.ts`: one fetch wrapper. Bearer token, typed `ApiError`, 401 → sign-out, retry of writes with the same idempotency key on network errors and `503 SALES_PAUSED`.
- `auth/`: session from the JWT (`sub`, `role`, `exp`), route guards for buyer and organizer.
- `pages/`: home, events (filters in the URL), event detail (live seat map, reserve), checkout (countdown, test cards, processing steps, results), account (bookings, booking detail, payment history), organizer console (live inventory, revenue, create event), auth, 404.

## Files changed in the backend repo (branch `feature/fr05-payment`, not committed)

- `services/order_service/saga.py`: purchase half of the Saga, recovery for every step.
- `services/order_service/orders_api.py`: `POST /orders/{id}/confirm`, `GET /orders`. `waiters.py`: payment fields.
- `services/payment_service/{main,payments,provider}.py`: the Payment Service (was a NOT_IMPLEMENTED stub).
- `services/inventory_service/seats.py`: lock, confirm, and release of PAYING. `catalog.py`: description, category, image, live counts, `GET /events/{id}`.
- `services/payment_provider_mock/main.py`: deterministic declining test token.
- `database/migrations/*/002_*.sql`: additive, nullable columns and one index, applied once by `init.sh`.
- `gateway/nginx.conf`: `/payments` route; `/metrics` and `/health` closed publicly; exact `/events` match.
- `docker-compose.yml`: provider URL; nginx waits for payment-service.
- `libs/trcommon/metrics.py`: payment and circuit metrics.
- `contracts/{openapi.yaml,MESSAGES.md,CONFIG.md}`: updated.
- Tests: `tests/e2e/test_e2e_payment.py` (new), `tests/unit/test_unit_payment.py` (new), `tests/integration/test_seat_engine.py` (new lock/confirm test), `tests/e2e/test_e2e_flows.py` (removed the "confirm returns 501" test).
