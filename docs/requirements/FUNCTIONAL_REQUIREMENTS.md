# Functional Requirements

**Source:** Phase 1 report, Table B-1 (FR-01 … FR-12). Wording is copied unchanged. Acceptance criteria are made testable here; they do not change what the requirement asks for.
**Statuses:** *Finished* (implemented, runs, passes its acceptance test with saved evidence) · *In progress* · *Not started*.
**Code paths** refer to the layout of `application/`.

| | Count |
|---|---|
| Total | 12 |
| Finished | 6 |
| Completion | **50 %** (Phase 2 minimum: 6 = 50 %) |

---

### FR-01 – Register and log in
* **Requirement:** Register with a unique username and log in to obtain a session token. *(Buyer, Organizer)*
* **Acceptance:** `POST /auth/register` → 201, duplicate → 409 USERNAME_TAKEN; `POST /auth/login` → 200 with a JWT valid 30 min; wrong password → 401.
* **Component:** order-service – Auth module. **Code:** `services/order/app/auth/`
* **Test:** `tests/integration/order/test_auth.py` · **Demo:** `curl -X POST :8080/auth/register …`
* **Status:** Finished · **Phase 2 scope:** yes

### FR-02 – Publish an event
* **Requirement:** Publish an event with date, sale-opening time, sections, seats and prices. *(Organizer)*
* **Acceptance:** `POST /events` (organizer only) creates event, sections and all seat rows in **one** transaction; one range per section afterwards (`SHOW RANGES`).
* **Component:** inventory-service – Catalog. **Code:** `services/inventory/app/catalog/`
* **Test:** `test_publish_event.py` · **Status:** Finished · **Phase 2:** yes

### FR-03 – Browse events and availability
* **Requirement:** List upcoming events and view seat availability per section. *(Buyer, no login)*
* **Acceptance:** `GET /events`, `GET /events/{id}/seats?section=A` without a token; PAYING shown as HELD; expired HELD shown as AVAILABLE.
* **Component:** inventory-service – Catalog. **Test:** `test_browse.py` · **Status:** Finished · **Phase 2:** yes

### FR-04 – Hold a seat for 120 s
* **Requirement:** Hold a specific seat, or the best available seat in a section, for 120 s. *(Buyer)*
* **Acceptance:** `POST /orders` with `Idempotency-Key` → 200 `{order_id, status: HELD, seat_no, expires_at}` or 409 SEAT_UNAVAILABLE, within 5 s; best-available tries up to 3 candidate seats.
* **Component:** order-service (API + Saga step RESERVING) → inventory-service (ReserveSeat). **Code:** `services/order/app/api/orders.py`, `services/inventory/app/seats/hold.py`
* **Test:** `test_hold.py`, `test_best_available.py` · **Status:** Finished · **Phase 2:** yes

### FR-05 – Confirm with payment and issue a ticket
* **Requirement:** Confirm a held seat: authorise payment through the payment provider and issue a ticket. *(Buyer)*
* **Acceptance:** `POST /orders/{id}/confirm` → 200 CONFIRMED (seat SOLD, payment AUTHORISED, ticket issued) or 402 PAYMENT_DECLINED / 409 HOLD_EXPIRED / 503 PAYMENT_UNAVAILABLE.
* **Component:** Saga orchestrator, inventory-service, payment-service, provider mock.
* **Test:** `test_saga_happy_path.py`, `test_saga_payment_declined.py` · **Status:** Not started · **Phase 2:** yes

### FR-06 – Release, and automatic expiry
* **Requirement:** Release a hold; unconfirmed holds are released automatically on expiry. *(Buyer, System)*
* **Acceptance:** `DELETE /orders/{id}` → 200 RELEASED, seat AVAILABLE; an abandoned hold is AVAILABLE within 120 s + 5 s and the order becomes EXPIRED.
* **Component:** Saga (RELEASING), inventory-service (release, sweeper). **Test:** `test_release.py`, `test_expiry.py` · **Status:** Finished · **Phase 2:** yes

### FR-07 – My tickets and sales summary
* **Requirement:** View own tickets; view sales summary per section (sold, held, available). *(Buyer; Organizer)*
* **Acceptance:** `GET /orders?mine=true` lists CONFIRMED orders with seat; `GET /events/{id}/summary` (organizer) gives counts per section.
* **Component:** order-service, inventory-service. **Status:** Not started · **Phase 2:** stretch goal

### FR-08 – Replicated key-value service
* **Requirement:** Store, read and delete namespaced key-value entries through a replicated KV service; seat state is not reachable through it. *(Organizer, Admin, System)*
* **Acceptance:** `PUT/GET/DELETE /kv/{namespace}/{key}`; read after acknowledged write returns it; `If-Match` version check gives 412 on conflict; KV code has no access to `inventory_db`.
* **Component:** order-service – KV module (`orders_db.kv_entries`, RF = 3). **Test:** `test_kv.py` · **Status:** Not started · **Phase 2:** yes

### FR-09 – Commands on durable queues
* **Requirement:** Process hold, confirm and release as commands on durable queues, with stable request IDs and correlated results. *(System)*
* **Acceptance:** each command is persisted in the outbox, published with a confirm to a durable quorum queue, carries `message_id = <saga_id>:<step>` and `correlation_id = saga_id`; replies are matched to the Saga.
* **Component:** shared messaging library (outbox, relay, inbox, consumer), RabbitMQ. **Test:** `test_outbox_relay.py`, `test_reply_correlation.py` · **Status:** Finished · **Phase 2:** yes

### FR-10 – Retries and dead-letter queue
* **Requirement:** Retry transient command failures with bounded backoff; move poison or exhausted commands to a DLQ; inspect and replay DLQ entries in an audited, idempotent way. *(System, Admin)*
* **Acceptance:** transient error → retry queues 1 s / 5 s / 25 s; after 5 attempts → `<queue>.dlq` with reason and attempt headers; `tools/dlq_replay.py replay` writes an audit row and has no second effect on a completed command.
* **Component:** messaging library, RabbitMQ, `tools/dlq_replay.py`. **Test:** `test_poison_to_dlq.py`, `test_dlq_replay_idempotent.py` · **Status:** In progress · **Phase 2:** yes

### FR-11 – Load shedding on holds
* **Requirement:** Reject new holds when the hold queue exceeds a configurable high-water mark, without discarding accepted commands. *(System)*
* **Acceptance:** above `HOLD_QUEUE_HIGH_WATER` (default 500): new holds → 429 within 100 ms; confirm/release still accepted; 0 accepted commands lost.
* **Component:** order-service – Admission Control. **Test:** `test_admission_429.py` · **Status:** Not started · **Phase 2:** yes

### FR-12 – Flash-sale simulation and health view
* **Requirement:** Run a simulated flash sale with N virtual buyers and an oversell audit; view node, broker and service health. *(Test Operator, Admin)*
* **Acceptance:** `python -m tools.race_sim --buyers N` produces a CSV and summary; `tools/audit.py` reports violations; a health view (Grafana dashboard) shows CockroachDB nodes, RabbitMQ and service instances.
* **Component:** tools, Prometheus, Grafana. **Status:** In progress · **Phase 2:** no – simulator and audit are built as test tools, the health view comes with bonus B2.

---

## Phase 2 scope

In scope (10): FR-01, 02, 03, 04, 05, 06, 08, 09, 10, 11. Stretch: FR-07. Final phase: FR-12.
