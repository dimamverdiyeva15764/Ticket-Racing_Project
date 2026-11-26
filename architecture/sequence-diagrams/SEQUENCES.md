# Sequence Diagrams – TARGET STATE

*Not implemented yet. Participants: **B** buyer, **N** NGINX, **O** order-service (API + Saga orchestrator), **MQ** RabbitMQ, **I** inventory-service, **P** payment-service, **PP** payment provider (mock), **DB** CockroachDB. "txn" = one local serializable transaction that also writes inbox/outbox rows. Every arrow from a service to MQ is an outbox row published by the relay after commit.*

## 1. Successful purchase

```mermaid
sequenceDiagram
    participant B as Buyer
    participant N as NGINX
    participant O as order-service
    participant MQ as RabbitMQ
    participant I as inventory-service
    participant P as payment-service
    participant PP as Provider
    B->>N: POST /orders {event, section A, seat 17} + Idempotency-Key K
    N->>O: forward
    O->>O: txn - idempotency_keys K, order PENDING, saga RESERVING, outbox ReserveSeat
    O-->>MQ: ReserveSeat (message_id = order:RESERVE)
    MQ-->>I: deliver
    I->>I: txn - inbox, UPDATE seat AVAILABLE to HELD token=order, outbox SeatReserved
    I-->>MQ: SeatReserved
    MQ-->>O: deliver
    O->>O: txn - inbox, saga HELD, order HELD
    O-->>N: 200 HELD, expires_at (API waited up to 5 s for the order to leave PENDING)
    N-->>B: 200 HELD
    B->>N: POST /orders/{id}/confirm + Idempotency-Key K2
    N->>O: forward
    O->>O: txn - saga LOCKING, outbox LockSeatForPayment
    O-->>MQ: LockSeatForPayment
    MQ-->>I: deliver
    I->>I: txn - seat HELD to PAYING if token matches and not expired
    I-->>MQ: SeatLocked
    MQ-->>O: deliver
    O->>O: txn - saga AUTHORISING, outbox AuthorisePayment
    O-->>MQ: AuthorisePayment
    MQ-->>P: deliver
    P->>P: txn - inbox, payment PENDING
    P->>PP: POST /payments/authorize key=order (no txn open)
    PP-->>P: AUTHORISED
    P->>P: txn - payment AUTHORISED, outbox PaymentAuthorised
    P-->>MQ: PaymentAuthorised
    MQ-->>O: deliver
    O->>O: txn - saga CONFIRMING, outbox ConfirmSeat
    O-->>MQ: ConfirmSeat
    MQ-->>I: deliver
    I->>I: txn - seat PAYING to SOLD
    I-->>MQ: SeatConfirmed
    MQ-->>O: deliver
    O->>O: txn - saga COMPLETED, order CONFIRMED
    O-->>B: 200 CONFIRMED (via NGINX)
```

## 2. Concurrent purchases of the same seat

```mermaid
sequenceDiagram
    participant O1 as order-service-1
    participant O2 as order-service-2
    participant MQ as RabbitMQ
    participant I1 as inventory-service-1
    participant I2 as inventory-service-2
    participant DB as CockroachDB (seat A-17 range)
    O1-->>MQ: ReserveSeat A-17 token=X
    O2-->>MQ: ReserveSeat A-17 token=Y
    MQ-->>I1: deliver X
    MQ-->>I2: deliver Y
    par two transactions at the same time
        I1->>DB: UPDATE seat SET HELD, token X WHERE status AVAILABLE
    and
        I2->>DB: UPDATE seat SET HELD, token Y WHERE status AVAILABLE
    end
    DB-->>I1: 1 row - commit OK
    DB-->>I2: conflict - SQLSTATE 40001 restart transaction
    I2->>DB: retry - same UPDATE
    DB-->>I2: 0 rows (seat now HELD by X)
    I1-->>MQ: SeatReserved for X
    I2-->>MQ: SeatUnavailable for Y
    Note over O1,O2: X order HELD, Y order REJECTED (409). Exactly one winner.
```

## 3. Duplicate purchase request

```mermaid
sequenceDiagram
    participant B as Buyer
    participant O1 as order-service-1
    participant O2 as order-service-2
    participant DB as CockroachDB
    B->>O1: POST /orders + Idempotency-Key K
    O1->>DB: txn - INSERT idempotency_keys (buyer, K, hash) + order + saga
    DB-->>O1: commit
    Note over B,O1: response lost on the network
    B->>O2: retry POST /orders + same Key K
    O2->>DB: txn - INSERT idempotency_keys (buyer, K)
    DB-->>O2: duplicate key
    O2->>DB: SELECT stored order for (buyer, K), compare request hash
    O2-->>B: same order_id and status as the first request
    Note over B,DB: one order, one Saga, one hold. Same key + different body would give 422.
```

## 4. Payment declined

```mermaid
sequenceDiagram
    participant O as order-service
    participant MQ as RabbitMQ
    participant I as inventory-service
    participant P as payment-service
    participant PP as Provider
    Note over O: saga AUTHORISING, seat PAYING
    O-->>MQ: AuthorisePayment
    MQ-->>P: deliver
    P->>PP: authorize key=order
    PP-->>P: DECLINED
    P->>P: txn - payment DECLINED, outbox PaymentDeclined
    P-->>MQ: PaymentDeclined
    MQ-->>O: deliver
    O->>O: txn - saga RELEASING, order PAYING, outbox ReleaseSeat (compensation)
    O-->>MQ: ReleaseSeat
    MQ-->>I: deliver
    I->>I: txn - seat PAYING to AVAILABLE if token matches
    I-->>MQ: SeatReleased
    MQ-->>O: deliver
    O->>O: txn - saga CANCELLED, order CANCELLED
    Note over O: buyer receives 402 PAYMENT_DECLINED, seat is sellable again
```

## 5. Reservation expiry

```mermaid
sequenceDiagram
    participant I as inventory-service sweeper
    participant DB as CockroachDB
    participant MQ as RabbitMQ
    participant O as order-service
    Note over I: every 5 s
    I->>DB: txn - UPDATE seats SET AVAILABLE WHERE HELD AND hold_expires < now() RETURNING token, plus outbox hold_expired per row
    I-->>MQ: hold_expired (token = order)
    MQ-->>O: deliver
    O->>O: txn - if saga HELD then EXPIRED, order EXPIRED, else ignore (late event)
    Note over I,O: even without the sweeper, the hold statement treats an expired hold as free
```

## 6. Saga compensation after payment (confirmation fails permanently)

```mermaid
sequenceDiagram
    participant O as order-service
    participant MQ as RabbitMQ
    participant I as inventory-service
    participant P as payment-service
    participant PP as Provider
    Note over O: saga CONFIRMING, payment AUTHORISED
    O-->>MQ: ConfirmSeat
    MQ-->>I: deliver
    I-->>MQ: ConfirmFailed PERMANENT (seat not PAYING with this token)
    MQ-->>O: deliver
    O->>O: txn - saga VOIDING, outbox VoidPayment
    O-->>MQ: VoidPayment
    MQ-->>P: deliver
    P->>PP: void key=order
    PP-->>P: VOIDED
    P-->>MQ: PaymentVoided
    MQ-->>O: deliver
    O->>O: txn - saga RELEASING, outbox ReleaseSeat
    O-->>MQ: ReleaseSeat
    MQ-->>I: deliver
    I-->>MQ: SeatReleased (idempotent even if already AVAILABLE)
    MQ-->>O: deliver
    O->>O: txn - saga CANCELLED, order CANCELLED, logged for review
```

## 7. Saga orchestrator crash

```mermaid
sequenceDiagram
    participant O1 as order-service-1
    participant O2 as order-service-2
    participant DB as CockroachDB
    participant MQ as RabbitMQ
    participant P as payment-service
    O1->>DB: txn - saga AUTHORISING, next_action_at = now + 5 s, outbox AuthorisePayment
    O1-->>MQ: AuthorisePayment
    Note over O1: CRASH (docker kill)
    MQ-->>P: deliver
    P-->>MQ: PaymentAuthorised
    MQ-->>O2: deliver (O1 consumer gone, message goes to O2)
    O2->>DB: txn - inbox, saga AUTHORISING to CONFIRMING, outbox ConfirmSeat
    Note over O2: if the reply had been lost, O2 recovery loop finds next_action_at passed and resends AuthorisePayment with the same message_id - P inbox deduplicates and P returns the stored result
```

## 8. Message broker failure

```mermaid
sequenceDiagram
    participant B as Buyer
    participant O as order-service
    participant DB as CockroachDB
    participant MQ as RabbitMQ
    Note over MQ: broker stopped
    B->>O: POST /orders
    O->>DB: txn - order + saga + outbox ReserveSeat
    DB-->>O: commit
    O-xMQ: publish fails (connection refused)
    O-->>B: 202 PENDING after 5 s (outcome pending, same key to poll or retry)
    Note over O: relay retries with backoff, outbox backlog grows, admission control may shed new holds
    Note over MQ: broker restarts
    O-->>MQ: relay publishes backlog
    Note over O,MQ: Sagas continue, nothing committed was lost
```

## 9. Database node failure

```mermaid
sequenceDiagram
    participant S as any service
    participant C1 as crdb1
    participant C2 as crdb2
    participant C3 as crdb3
    Note over C2: crdb2 is leaseholder and Raft leader for range R (seats, section A)
    S->>C1: UPDATE seat in range R (C1 is the SQL gateway)
    C1->>C2: forward to leaseholder
    Note over C2: CRASH
    C1-xC2: no response
    Note over C1,C3: Raft election timeout - C1 or C3 becomes leader of R (2 of 3 votes), lease moves
    C1->>C3: retry on new leaseholder
    C3->>C1: replicate log entry, majority 2 of 3 reached
    C3-->>C1: committed
    C1-->>S: OK (after a pause that we will measure)
    Note over S: if the pause exceeds 2 s the statement times out, the service retries or returns 503
```

## 10. Payment response timeout (late success)

```mermaid
sequenceDiagram
    participant P as payment-service
    participant PP as Provider
    participant MQ as RabbitMQ
    participant O as order-service
    P->>PP: authorize key=order (timeout 2 s)
    Note over PP: records AUTHORISED but answers after 3 s
    P--xPP: timeout - outcome UNKNOWN, not DECLINED
    P->>PP: GET /payments/order (status by key)
    PP-->>P: AUTHORISED
    P-->>MQ: PaymentAuthorised
    MQ-->>O: deliver, saga continues to CONFIRMING
    Note over P,O: if status is still unknown, P replies PaymentUnknown, O retries with the same key, after the last attempt O moves to VOIDING
```

## 11. Compensation failure

```mermaid
sequenceDiagram
    participant O as order-service
    participant MQ as RabbitMQ
    participant I as inventory-service
    participant A as Administrator
    Note over O: saga RELEASING, inventory-service down
    loop up to 5 attempts, backoff 1, 2, 4, 8, 16 s
        O-->>MQ: ReleaseSeat (same message_id)
    end
    O->>O: txn - saga NEEDS_ATTENTION, order UNDER_REVIEW
    Note over MQ: the unprocessed command is dead-lettered to inventory.commands.dlq
    A->>MQ: dlq_replay.py replay after inventory is back
    MQ-->>I: deliver
    I-->>MQ: SeatReleased
    MQ-->>O: deliver, saga CANCELLED
```

## 12. System recovery after quorum loss

```mermaid
sequenceDiagram
    participant B as Buyer
    participant O as order-service
    participant DB as CockroachDB
    Note over DB: crdb2 and crdb3 stopped - ranges have no majority
    B->>O: POST /orders
    O->>DB: txn
    DB--xO: statement timeout 2 s
    O-->>B: 503 SALES_PAUSED (no partial write)
    Note over O: Saga timers cannot fire, nothing is lost, they wait
    Note over DB: crdb2 restarts - majority 2 of 3 restored, it catches up from the Raft log
    O->>DB: recovery loop - sagas with next_action_at passed
    DB-->>O: rows
    O->>O: resend pending commands (same message_ids)
    Note over B,DB: sales resume, target within 30 s of a node returning
```
