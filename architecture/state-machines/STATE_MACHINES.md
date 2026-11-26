# State Machines – TARGET STATE

Every transition is executed by **one conditional UPDATE inside one local transaction** (`… WHERE state = <expected from-state> …`). If the row is not in the expected state, 0 rows change and the transition is rejected – this is how invalid transitions are prevented, even with concurrent replicas.

## 1. Seat (inventory-service, table `seats`)

```mermaid
stateDiagram-v2
    [*] --> AVAILABLE: event published
    AVAILABLE --> HELD: ReserveSeat (token = order_id, expires now + 120 s)
    HELD --> AVAILABLE: ReleaseSeat with same token
    HELD --> AVAILABLE: expiry (sweeper) or reclaimed by a new hold after expiry
    HELD --> PAYING: LockSeatForPayment, same token, not expired
    PAYING --> SOLD: ConfirmSeat, same token
    PAYING --> AVAILABLE: ReleaseSeat (compensation), same token
    SOLD --> [*]
```

| Invalid transition | Why rejected |
|---|---|
| AVAILABLE → PAYING / SOLD | a seat must be held first |
| HELD → SOLD | payment must be in progress (PAYING) first |
| HELD (expired) → PAYING | hold expired; buyer gets HOLD_EXPIRED |
| PAYING → HELD, SOLD → anything | no path back; refunds are out of scope |
| any transition with a foreign token | SAF-3 hold ownership |

## 2. Order (order-service, table `orders`) – derived from the Saga

```mermaid
stateDiagram-v2
    [*] --> PENDING: POST /orders
    PENDING --> HELD: SeatReserved
    PENDING --> REJECTED: SeatUnavailable
    HELD --> PAYING: buyer confirms
    HELD --> CANCELLED: buyer releases
    HELD --> EXPIRED: hold_expired event
    PAYING --> CONFIRMED: SeatConfirmed
    PAYING --> CANCELLED: declined, or voided and released
    PAYING --> EXPIRED: hold expired before lock
    PAYING --> UNDER_REVIEW: compensation exhausted
    UNDER_REVIEW --> CANCELLED: admin replay succeeds
    CONFIRMED --> [*]
    REJECTED --> [*]
    CANCELLED --> [*]
    EXPIRED --> [*]
```

Invalid examples: CONFIRMED → CANCELLED (no refunds), EXPIRED → PAYING, REJECTED → HELD.

## 3. Payment (payment-service, table `payments`)

```mermaid
stateDiagram-v2
    [*] --> PENDING: AuthorisePayment received, row created
    PENDING --> AUTHORISED: provider AUTHORISED
    PENDING --> DECLINED: provider DECLINED or breaker open
    PENDING --> UNKNOWN: timeout or 5xx
    UNKNOWN --> AUTHORISED: status query says AUTHORISED
    UNKNOWN --> DECLINED: status query says DECLINED or NOT_FOUND
    UNKNOWN --> VOIDED: VoidPayment
    AUTHORISED --> VOIDED: VoidPayment (compensation)
    PENDING --> VOIDED: VoidPayment
    DECLINED --> [*]
    VOIDED --> [*]
    AUTHORISED --> [*]: order confirmed
```

Invalid examples: VOIDED → AUTHORISED (a void is final; the mock also enforces it), DECLINED → AUTHORISED.

## 4. Saga (order-service, table `sagas`)

```mermaid
stateDiagram-v2
    [*] --> RESERVING
    RESERVING --> HELD: SeatReserved
    RESERVING --> REJECTED: SeatUnavailable
    HELD --> LOCKING: buyer confirm
    HELD --> RELEASING: buyer release
    HELD --> EXPIRED: hold_expired
    LOCKING --> AUTHORISING: SeatLocked
    LOCKING --> EXPIRED: HoldExpired
    AUTHORISING --> CONFIRMING: PaymentAuthorised
    AUTHORISING --> RELEASING: PaymentDeclined
    AUTHORISING --> VOIDING: unknown after max attempts
    CONFIRMING --> COMPLETED: SeatConfirmed
    CONFIRMING --> VOIDING: permanent failure
    VOIDING --> RELEASING: PaymentVoided
    VOIDING --> NEEDS_ATTENTION: attempts exhausted
    RELEASING --> CANCELLED: SeatReleased
    RELEASING --> NEEDS_ATTENTION: attempts exhausted
    COMPLETED --> [*]
    REJECTED --> [*]
    CANCELLED --> [*]
    EXPIRED --> [*]
    NEEDS_ATTENTION --> [*]
```

A reply is applied only if it belongs to the Saga's **current step**; anything else (late duplicate, out-of-order) is logged and acknowledged without effect. Retries inside a state (resend after timeout) do not change the state, only `attempt` and `next_action_at`.
