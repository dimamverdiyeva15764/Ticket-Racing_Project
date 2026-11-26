# Saga Design – the Purchase Workflow

*Design document (Step 1). Nothing here is implemented yet. Diagrams: [`../../architecture/state-machines/STATE_MACHINES.md`](../../architecture/state-machines/STATE_MACHINES.md) and [`../../architecture/sequence-diagrams/SEQUENCES.md`](../../architecture/sequence-diagrams/SEQUENCES.md).*

## 1. Why TicketRace needs a Saga at all

CockroachDB gives us ACID transactions, so why not do the whole purchase in one transaction?

1. **The payment provider is outside our database.** A database transaction cannot include "charge this card". If we called the provider inside a transaction and the transaction then had to retry (SQLSTATE 40001), the customer could be charged twice. If the transaction rolled back after the call, the money would be taken with no ticket.
2. **Each service owns its own data** (AD-02). order-service may not write `inventory_db` directly.

So the purchase is a **sequence of local ACID transactions**, one per service, connected by messages. If a later step fails, earlier committed steps are **semantically undone by new transactions** (compensations). That is a Saga (Garcia-Molina & Salem, 1987).

> **A compensation is not a rollback.** A rollback erases an uncommitted change. A compensation is a *new, committed business operation* that reverses the meaning of an earlier committed one – e.g. "release seat B-17" after "hold seat B-17". Both remain in the history.

## 2. Options compared

| Approach | How it works | For TicketRace | Verdict |
|---|---|---|---|
| **Single DB transaction** | One ACID transaction over all data | Cannot include the external payment call; breaks data ownership | Not sufficient |
| **Two-Phase Commit (2PC)** | Coordinator asks every participant to *prepare*, then *commit* | A payment provider does not offer prepare/commit; 2PC blocks if the coordinator fails after prepare; locks held across network calls | Rejected (explained conceptually only) |
| **Choreography Saga** | Each service reacts to the previous service's event; no central coordinator | Purchase state is spread over three services; hard to see "where is order X?"; recovery logic duplicated | Rejected |
| **Orchestration Saga** | One orchestrator stores the workflow state and tells each service what to do | One table shows every purchase's state; one place for timeouts, retries and compensations; easy to demonstrate | **Selected** |

One event is still choreographed: when a hold expires, inventory-service publishes `hold_expired`, and the orchestrator reacts. That is a fact, not a command, so an event is the natural form.

## 3. What a Saga does **not** give us

* **No global isolation.** Between steps, other transactions can see intermediate states (a seat is HELD, a payment is AUTHORISED but the seat is not yet SOLD). We protect invariants with **semantic locks**: a HELD or PAYING seat cannot be taken by anyone else, so the intermediate state is visible but harmless.
* **No global atomicity at a single instant.** The system is *eventually* consistent across services: every Saga ends in a valid terminal state, or in an explicitly tracked `NEEDS_ATTENTION` state – never silently half-done.

## 4. Participants and their local transactions

| Step | Service | Local transaction (one `run_txn`, includes inbox + outbox) | Compensation |
|---|---|---|---|
| S0 Create order | order-service | INSERT idempotency key, order (PENDING), Saga (RESERVING), outbox `ReserveSeat` | Order → CANCELLED / EXPIRED / REJECTED |
| S1 Reserve seat | inventory-service | Conditional UPDATE seat AVAILABLE → HELD (token = order_id, expires now()+120 s), outbox reply | `ReleaseSeat`: HELD/PAYING → AVAILABLE if token matches |
| S2 Lock for payment | inventory-service | Conditional UPDATE HELD → PAYING if token matches and not expired | `ReleaseSeat` |
| S3 Authorise payment | payment-service | T1: INSERT payment PENDING. *Provider call outside transaction.* T2: payment AUTHORISED / DECLINED + outbox reply | `VoidPayment`: provider void by key, payment → VOIDED |
| S4 Confirm seat | inventory-service | Conditional UPDATE PAYING → SOLD if token matches, outbox reply | none (point of no return – see §7) |
| S5 Complete | order-service | Order → CONFIRMED, Saga → COMPLETED | – |

S0 and S5 run in the orchestrator's own database; S1–S4 run in the participants. The **buyer's confirm request** (FR-05) is what moves the Saga from HELD to S2; the hold (FR-04) and the confirm are two separate user actions, exactly as in Phase 1.

## 5. Saga states

| State | Meaning | Waiting for | Next on success | On failure |
|---|---|---|---|---|
| `RESERVING` | `ReserveSeat` sent | `SeatReserved` / `SeatUnavailable` | `HELD` | `REJECTED` (nothing to undo) |
| `HELD` | Seat held for the buyer | buyer confirm / release, or `hold_expired` event | `LOCKING` | `RELEASING` (buyer release), `EXPIRED` (event) |
| `LOCKING` | `LockSeatForPayment` sent | `SeatLocked` / `HoldExpired` | `AUTHORISING` | `EXPIRED` |
| `AUTHORISING` | `AuthorisePayment` sent | `PaymentAuthorised` / `PaymentDeclined` / `PaymentUnknown` | `CONFIRMING` | Declined → `RELEASING`; Unknown → retry, after max attempts `VOIDING` |
| `CONFIRMING` | `ConfirmSeat` sent | `SeatConfirmed` | `COMPLETED` | permanent failure → `VOIDING` |
| `VOIDING` | `VoidPayment` sent (compensation) | `PaymentVoided` | `RELEASING` | retry; after max attempts `NEEDS_ATTENTION` |
| `RELEASING` | `ReleaseSeat` sent (compensation) | `SeatReleased` | `CANCELLED` | retry; after max attempts `NEEDS_ATTENTION` |
| `COMPLETED` | terminal – order CONFIRMED | – | – | – |
| `REJECTED` | terminal – seat was not available | – | – | – |
| `CANCELLED` | terminal – released, declined or compensated | – | – | – |
| `EXPIRED` | terminal – buyer did not confirm in 120 s | – | – | – |
| `NEEDS_ATTENTION` | terminal for automation; listed for an administrator, who can replay it | admin | – | – |

**Order status** shown to the buyer is derived from the Saga state: RESERVING → `PENDING`; HELD → `HELD`; LOCKING / AUTHORISING / CONFIRMING / VOIDING → `PAYING`; then `CONFIRMED`, `REJECTED`, `CANCELLED`, `EXPIRED`; NEEDS_ATTENTION → `UNDER_REVIEW`.

## 6. Persistence and recovery

```sql
-- orders_db (simplified)
CREATE TABLE sagas (
  saga_id        UUID PRIMARY KEY,          -- = order_id
  state          STRING NOT NULL,
  current_step   STRING NOT NULL,           -- e.g. 'AUTHORISE_PAYMENT'
  attempt        INT NOT NULL DEFAULT 1,
  next_action_at TIMESTAMPTZ NOT NULL,      -- when to resend or time out
  deadline_at    TIMESTAMPTZ,               -- e.g. hold expiry for HELD
  version        INT NOT NULL DEFAULT 0,    -- optimistic concurrency between orchestrator replicas
  last_error     STRING,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE saga_log (                     -- every transition, for debugging and the report
  saga_id UUID, seq INT, from_state STRING, to_state STRING,
  cause STRING, message_id STRING, at TIMESTAMPTZ DEFAULT now(),
  PRIMARY KEY (saga_id, seq)
);
```

* **Every transition is one local transaction**: read the Saga, check the transition is valid, update state + version, append to `saga_log`, insert the next command into `outbox`, insert the reply's `message_id` into `inbox`.
* **Timers are rows, not memory.** `next_action_at` survives a crash. A recovery loop in every orchestrator replica runs once per second: `SELECT … FROM sagas WHERE next_action_at <= now() AND state NOT IN (terminal states) LIMIT 50`, and for each row resends the current command (same `message_id`) or applies a timeout transition.
* **Two orchestrator replicas** may pick the same Saga. The update has `WHERE version = $v`; under serializable isolation only one succeeds; the other sees 0 rows and moves on.
* **Orchestrator crash**: nothing is lost – the state, the pending command (outbox) and the timer are all in CockroachDB. The surviving replica's recovery loop continues the Saga. This is scenario F-06.

## 7. Retry, backoff and timeouts

| Item | Value | Why |
|---|---|---|
| Reply timeout per step | 5 s | matches LIV-2 (answer within 5 s) |
| Resends per step | up to 5, delays 1, 2, 4, 8, 16 s + jitter | bounded; jitter avoids synchronised retry storms |
| Forward step exhausted | AUTHORISING → `VOIDING`; CONFIRMING → `VOIDING`; others → compensation | never leave money or a seat stuck |
| Compensation exhausted | `NEEDS_ATTENTION` + message in DLQ | explicitly tracked unresolved state |
| Hold deadline | 120 s (FR-04) | after which the seat may be sold to someone else |
| Payment deadline | 60 s after LOCKING | seat in PAYING is not given away while payment is in progress |

**Point of no return.** Once the payment is AUTHORISED and the seat is PAYING (owned by this order), confirming the seat should always succeed – nobody else can touch a PAYING seat. So CONFIRMING is retried, not compensated, unless inventory reports a *permanent* error (e.g. the seat is not PAYING with this token, which indicates a bug). In that case the payment is voided and the order cancelled.

## 8. Duplicate and out-of-order messages

* **Duplicates** – the inbox primary key (`message_id`) rejects a second processing; the duplicate is acknowledged and dropped.
* **Late replies** – every reply carries `saga_id`, `step` and `attempt`. The orchestrator applies a reply only if `step == current_step`; a reply for an older step (e.g. a second `SeatReserved` after the Saga already moved to HELD) is logged and ignored.
* **Commands** sent twice with the same `message_id` are deduplicated by the participant's inbox; commands sent again *after* the first one was processed return the stored outcome because the operation itself is idempotent (token checks).

## 9. Ambiguous external outcomes

The payment call can time out after the provider charged the card. payment-service then (a) queries the provider by payment key; (b) if the status is still unknown, replies `PaymentUnknown`; (c) the orchestrator resends `AuthorisePayment` with the **same key** (the provider returns the first result); (d) after the last attempt the orchestrator moves to `VOIDING` – voiding is safe whether or not the authorisation happened, and the mock provider treats a void as final (a late authorisation after a void returns DECLINED).

## 10. Invariants and how they are protected

| Invariant | Protection |
|---|---|
| I1 A seat is SOLD at most once | Serializable conditional UPDATE on the seat row (inventory) |
| I2 A seat is SOLD only after its payment is AUTHORISED | Orchestrator sends `ConfirmSeat` only in state AUTHORISING → CONFIRMING; audit checks it |
| I3 No AUTHORISED payment remains without a SOLD seat or a VOID, beyond the Saga deadline | VOIDING compensation; audit flags anything older than 60 s |
| I4 Duplicate requests or messages never create a second order, hold or charge | Idempotency keys, inbox, payment key |
| I5 A failed purchase does not consume a seat permanently | RELEASING compensation; hold expiry |
| I6 Every Saga reaches a terminal state or NEEDS_ATTENTION | persistent timers and bounded retries |

## 11. Who implements what (our work vs infrastructure)

| Our code | Provided by infrastructure |
|---|---|
| Saga state machine, transition validation, timers, recovery loop | CockroachDB serializable transactions, Raft replication |
| Outbox table + relay; inbox table + consumer logic | RabbitMQ persistence, publisher confirms, redelivery |
| Compensations and idempotent participant handlers | Quorum queues, dead-letter exchanges |
| Circuit breaker, payment status reconciliation | – |
