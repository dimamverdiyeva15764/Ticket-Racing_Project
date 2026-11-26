# Business Flow – a Hold, Step by Step

## Beginner version

1. **Ali (organizer)** publishes "Spring Concert" with section A (50 seats). All 50 seats are created at once.
2. **Dilara (buyer)** asks for seat A-17. Her request carries a random *Idempotency-Key* – like a receipt number – so that if her Wi-Fi drops and the app sends the request again, she still gets only one order.
3. The **order-service** writes three things in one go: her order (PENDING), a "to-do list" for the purchase (the Saga), and a letter to the inventory-service ("please reserve A-17 for order X").
4. The **message broker** delivers the letter. The **inventory-service** checks seat A-17: if it is free, it marks it HELD for order X for 120 seconds – in one step that two people can never both win. It writes its answer letter.
5. The order-service reads the answer, marks the order HELD and Dilara sees "seat A-17 held until 10:42".
6. If Dilara releases the seat, the same chain runs with a "release" letter. If she does nothing, after 120 s the seat becomes free again automatically and her order becomes EXPIRED.
7. If **Vusat** asks for A-17 at the same moment, he gets "seat taken" – never a second ticket.

## Technical version (files, endpoints, SQL, messages)

| Step | Component / file | What happens |
|---|---|---|
| 1 | `POST /events` → `inventory_service/catalog.py::publish_event` | One serializable transaction: `INSERT events`, `INSERT sections`, `INSERT seats … generate_series(1, n)`. Then `ALTER TABLE seats SPLIT AT VALUES (event, section)` per section → one range (one Raft group) per section. |
| 2 | Client → NGINX `:8080` → `order_service/orders_api.py::create_order` | JWT checked (`trcommon/auth.py::require("buyer")`), `Idempotency-Key` required. |
| 3 | `run_txn(txn)` (`trcommon/db.py`) | In ONE transaction: `idempotency.lookup/remember` → `INSERT orders (PENDING)` → `INSERT sagas (RESERVING, next_action_at = now()+5 s)` → `INSERT saga_log` → `outbox.enqueue(ReserveSeat)`. 40001 → retried; 40003 → 202 "retry with the same key". |
| 4 | `trcommon/outbox.py::OutboxRelay` | Woken after commit; claims the row, publishes to exchange `tr.commands`, routing key `inventory`, waits for the **publisher confirm**, marks `published_at`. |
| 5 | `trcommon/consumer.py` in inventory-service | Delivery from quorum queue `inventory.commands`. ONE transaction: `INSERT inbox(message_id)` (duplicate → skip) + `seats.reserve()` + `outbox.enqueue(SeatReserved)`. ACK only after commit. |
| 6 | `inventory_service/seats.py::reserve` | `UPDATE seats SET status='HELD', hold_token=order_id, hold_expires=now()+120 s WHERE … AND (status='AVAILABLE' OR (status='HELD' AND hold_expires < now())) RETURNING seat_no` – 1 row = won, 0 rows = taken. |
| 7 | `order_service/saga.py::handle_message` | Reply from `order.saga-replies`: transition RESERVING → HELD (only if the Saga is still RESERVING), `UPDATE orders SET status='HELD', seat_no, expires_at`. After commit: broadcast a hint on `tr.notify` so the replica holding the HTTP request wakes up. |
| 8 | `order_service/waiters.py::wait_for_order` | The HTTP request was waiting (≤ 5 s); it re-reads the order and returns `200 {status: HELD, seat_no, expires_at}`. |
| Release | `DELETE /orders/{id}` → `saga.request_release` | HELD → RELEASING + `ReleaseSeat`; inventory `UPDATE … SET status='AVAILABLE' WHERE hold_token = order_id`; reply `SeatReleased` → CANCELLED. |
| Expiry | `inventory_service/sweeper.py` (every 5 s) | Expired HELD seats → AVAILABLE + `HoldExpired` event → Saga HELD → EXPIRED. The hold statement already treats an expired seat as free, so correctness never depends on the sweeper. |
| Crash | `saga.py::recovery_loop` (every 1 s) | Sagas whose `next_action_at` passed (reply lost, replica crashed) get the command re-sent; after 5 attempts a reservation is compensated with a release. |

Metrics updated on the way (`trcommon/metrics.py`): `tr_http_requests_total`, `tr_db_txn_total`, `tr_db_txn_retries_total`, `tr_outbox_published_total`, `tr_messages_consumed_total`, `tr_inbox_duplicates_total`, `tr_saga_transitions_total`, `tr_seat_holds_total`.

## Not in the Phase 2 baseline (backlog)

Payment and confirmation (FR-05) – the Saga steps LOCKING → AUTHORISING → CONFIRMING with compensations (void payment, release seat) are designed in `docs/design/SAGA.md` and listed in `phase-2/BACKLOG.md`.
