# Failure Scenarios and Solutions

*Design document (Step 1). Fields "Actual final state" and "Observed metrics" are filled only from real runs; until then they say **not run**.*

## 1. Failure classes (course terminology)

| Class | Meaning | TicketRace examples |
|---|---|---|
| Crash (fail-stop) | A process stops and does nothing more | Service, orchestrator or CockroachDB node killed |
| Omission | A message or response is lost | Payment reply lost; broker unavailable; message never published |
| Timing | A response arrives too late | Slow payment provider; slow database during lease transfer |
| Network partition | Nodes alive but cannot reach each other | One CockroachDB node detached from the network |
| Database failure | Storage tier unavailable or without quorum | Two of three nodes down |
| Application failure | Bug or exception in our code | Poison message that always fails |
| Business failure | A valid "no" from the domain | Seat taken, card declined, hold expired |
| Partial failure | One part of a multi-step operation succeeded, another failed | Payment authorised but seat confirmation failed |

Byzantine (malicious or arbitrary) failures are out of scope.

## 2. Overview

| ID | Scenario | Class | Solution | Component | Phase |
|---|---|---|---|---|---|
| F-01 | Two buyers want the last seat | Concurrency | Serializable conditional UPDATE | inventory-service | 2 |
| F-02 | Same purchase request sent twice | Omission (client retry) | Idempotency key | order-service | 2 |
| F-03 | Payment declined after the seat is held | Business | Saga compensation: release seat | Orchestrator | 2 |
| F-04 | Payment succeeds but the response is lost | Omission / timing | Status query by key, idempotent retry, void | payment-service, Orchestrator | 2 |
| F-05 | Seat confirmation fails after payment | Partial | Retry; void payment if permanent | Orchestrator | 2 |
| F-06 | Orchestrator crashes mid-Saga | Crash | Persistent Saga state + recovery loop | Orchestrator | 2 |
| F-07 | Service crashes after commit, before publish | Crash | Transactional Outbox | all services | 2 |
| F-08 | RabbitMQ unavailable | Crash / omission | Outbox keeps messages; relay retries | all services | 2 |
| F-09 | Message delivered twice | Omission (redelivery) | Inbox deduplication | all consumers | 2 |
| F-10 | Compensation fails | Partial | Persistent retry, then NEEDS_ATTENTION + DLQ | Orchestrator | 2 |
| F-11 | Hold expires while the buyer pays | Timing | PAYING state; validated transitions | inventory-service | 2 |
| F-12 | Service instance crashes | Crash | NGINX failover; redelivery to other replica | NGINX, RabbitMQ | 2 |
| F-13 | CockroachDB node crashes | Database crash | Raft re-election, lease transfer | CockroachDB | 2 |
| F-14 | Database loses quorum | Database | Fast 503, no partial writes, retry after recovery | all services | 2 |
| F-15 | Network partition of one DB node | Partition | Majority side continues; minority cannot commit | CockroachDB | 2 (if time) |
| F-16 | Sudden traffic spike | Overload | Admission control (429), scaling | order-service | 2 |
| F-17 | Payment provider slow or failing | Timing | Timeouts + circuit breaker | payment-service | 2 |

## 3. Detailed analyses

Each scenario: initial state → injection → what would go wrong → solution → recovery → expected state → planned test. "Actual" and "metrics" are **not run** for all scenarios at this stage.

### F-01 Two buyers want the last seat
* **Initial state:** seat A-50 AVAILABLE; 200 buyers send holds for it at the same moment through both order-service replicas.
* **Injection:** concurrency only (load generator, `asyncio.gather`).
* **Without solution:** read-then-write logic ("is it free? then take it") lets two transactions both read AVAILABLE and both write HELD → double sale.
* **Invariant threatened:** I1.
* **Solution:** a single conditional `UPDATE seats SET status='HELD', hold_token=$t … WHERE … AND (status='AVAILABLE' OR (status='HELD' AND hold_expires < now())) RETURNING seat_no` in a SERIALIZABLE transaction. Conflicting transactions are ordered; the loser either sees 0 rows or gets 40001 and retries, then sees 0 rows.
* **Recovery:** none needed – losers receive SEAT_UNAVAILABLE.
* **Expected:** exactly 1 hold, 199 SEAT_UNAVAILABLE; audit clean.
* **Test:** `tests/integration/inventory/test_concurrent_hold_one_winner.py`; experiment S1.

### F-02 Duplicate purchase request
* **Initial state:** buyer sends `POST /orders` with `Idempotency-Key: K`; network drops the response; client resends with the same key, possibly to the other replica.
* **Without solution:** two orders, two holds, possibly two charges.
* **Invariant:** I4.
* **Solution:** `idempotency_keys` primary key (username, key) inserted in the same transaction as the order. Second request: duplicate key → read stored response. Same key + different body → 422.
* **Expected:** one order; both responses identical.
* **Test:** `test_idempotent_create_order.py` (sequential and concurrent variants).

### F-03 Payment declined after the seat is held
* **Initial state:** Saga AUTHORISING, seat PAYING.
* **Injection:** mock provider mode `decline_rate=1.0`.
* **Without solution:** seat stays PAYING forever – inventory permanently lost.
* **Invariant:** I5.
* **Solution:** orchestrator → RELEASING → `ReleaseSeat` → seat AVAILABLE → Saga CANCELLED, order CANCELLED (HTTP 402 to the buyer).
* **Expected:** seat AVAILABLE, payment DECLINED, order CANCELLED.
* **Test:** `test_saga_payment_declined.py`; experiment S4.

### F-04 Payment succeeds but the response is lost
* **Initial state:** Saga AUTHORISING.
* **Injection:** mock mode `late_success` – records AUTHORISED but answers after 3 s (client timeout 2 s).
* **Without solution:** treating the timeout as a decline releases the seat while the customer is charged.
* **Invariants:** I2, I3.
* **Solution:** timeout = UNKNOWN, not DECLINED. payment-service queries status by key → AUTHORISED → normal path. If still unknown after retries → VOIDING then RELEASING.
* **Expected:** either CONFIRMED with an authorised payment, or CANCELLED with a VOIDED payment – never "charged without ticket".
* **Test:** `test_saga_payment_unknown.py`; S4.

### F-05 Seat confirmation fails after payment
* **Initial state:** payment AUTHORISED, Saga CONFIRMING.
* **Injection:** stop inventory-service replicas for 20 s, then restart.
* **Without solution:** money taken, seat never SOLD.
* **Solution:** `ConfirmSeat` resent with backoff (same message_id); the seat is PAYING with our token, so no one else can take it; on restart the command succeeds. A permanent error → VOIDING → RELEASING.
* **Expected:** CONFIRMED after inventory returns; audit clean.
* **Test:** `test_saga_confirm_retry.py`.

### F-06 Orchestrator crashes mid-Saga
* **Initial state:** 20 purchases in AUTHORISING / CONFIRMING.
* **Injection:** `docker kill` one order-service replica, or `CRASH_AT=after_saga_commit_before_ack`.
* **Without solution:** in-memory workflows lost; seats and payments stuck.
* **Solution:** Saga state, next command (outbox) and timer (`next_action_at`) are in CockroachDB; the other replica's recovery loop resumes; unacked replies are redelivered to it.
* **Expected:** all 20 reach a terminal state; no duplicate charges.
* **Test:** `test_orchestrator_crash_recovery.py`; experiment S3.

### F-07 Service crashes after commit, before publish
* **Injection:** `CRASH_AT=after_commit_before_publish` in inventory-service.
* **Without solution:** seat is HELD but the orchestrator never hears about it; seat locked for 120 s and the buyer gets no answer.
* **Solution:** the reply is in the outbox row written by the same transaction; after restart (or by the other replica's relay) it is published.
* **Expected:** reply delivered after restart; Saga continues.
* **Test:** `test_outbox_survives_crash.py`.

### F-08 RabbitMQ unavailable
* **Injection:** `docker stop rabbitmq` for 30 s during load.
* **Without solution:** publishes fail; work lost or API errors.
* **Solution:** API transactions still commit (they only write the outbox); relays retry with backoff and drain the backlog after the broker returns. New holds may be shed if the outbox backlog passes the high-water mark.
* **Expected:** outbox backlog grows, then returns to 0; no lost Saga.
* **Test:** experiment S3 (b).

### F-09 Message delivered twice
* **Injection:** consumer killed after commit, before ack (`CRASH_AT=after_commit_before_ack`) → broker redelivers.
* **Without solution:** second hold attempt, second payment authorisation.
* **Solution:** inbox primary key on `message_id`; duplicate skipped; message acked.
* **Expected:** one effect; inbox-duplicate counter +1.
* **Test:** `test_inbox_duplicate.py`.

### F-10 Compensation fails
* **Injection:** inventory stopped while the Saga is RELEASING.
* **Solution:** resend with backoff; after 5 attempts → NEEDS_ATTENTION, message copied to DLQ, admin can replay (`tools/dlq_replay.py`).
* **Expected:** NEEDS_ATTENTION listed; after replay → CANCELLED.
* **Test:** `test_compensation_exhausted.py`.

### F-11 Hold expires during the purchase
* **Injection:** `HOLD_SECONDS=2`, buyer confirms after 3 s.
* **Solution:** `LockSeatForPayment` requires HELD + same token + not expired; otherwise reply HoldExpired → Saga EXPIRED; no payment attempted. Once PAYING, the seat does not expire.
* **Expected:** 409 HOLD_EXPIRED, no payment row.
* **Test:** `test_confirm_after_expiry.py`.

### F-12 Service instance crashes
* **Injection:** `docker kill` one replica of each service under load.
* **Solution:** NGINX marks it down after 2 failures and routes to the other; its unacked messages are redelivered to the other replica; clients retry with the same idempotency key.
* **Expected:** ≥ 99 % success, traffic moved within 10 s (FT-4).
* **Test:** experiment S3 (a).

### F-13 CockroachDB node crashes
* **Injection:** `docker kill crdb2` under steady load.
* **Solution:** ranges whose Raft leader or leaseholder was on crdb2 elect a new leader among the two survivors (quorum 2 of 3); the driver connects to another node.
* **Expected:** short write pause (to be measured), then ≥ 99 % success; 0 double sales.
* **Test:** experiment S2 (a).

### F-14 Database loses quorum
* **Injection:** stop crdb2 and crdb3.
* **Solution:** 2 s statement timeout → `DatabaseUnavailable` → HTTP 503 SALES_PAUSED; Saga steps are retried later via timers; no partial writes because each step is one transaction.
* **Expected:** 503 within 2 s; after one node returns, Sagas resume within 30 s.
* **Test:** experiment S2 (b).

### F-15 Network partition of one database node
* **Injection:** `docker network disconnect tr-net crdb3`.
* **Solution:** the majority (crdb1, crdb2) keeps quorum and continues; crdb3 cannot commit anything.
* **Expected:** as F-13; after reconnect, crdb3 catches up from the Raft log or a snapshot.
* **Test:** experiment S2 (c).

### F-16 Sudden traffic spike
* **Injection:** load generator overload profile (3× normal).
* **Solution:** admission control returns 429 for new holds above the high-water mark; confirm/release always admitted.
* **Expected:** 429 within 100 ms; 0 accepted commands lost; confirm p95 ≤ 400 ms.
* **Test:** experiment S5.

### F-17 Payment provider slow or failing
* **Injection:** mock mode `fail_rate=1.0` or `delay_ms=3000`.
* **Solution:** 2 s timeout; circuit breaker opens after 5 consecutive failures for 30 s; while open, payments fail fast and Sagas compensate.
* **Expected:** breaker OPEN within 5 failures; open-state replies < 100 ms; no seat SOLD without authorisation.
* **Test:** `test_breaker_transitions.py`; S4.
