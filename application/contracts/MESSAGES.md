# Messaging Contract (RabbitMQ)

## Topology

Declared idempotently by every service at start-up from one shared module (`application/libs/trcommon/topology.py`), so all services always agree.

| Exchange | Type | Routing key | Queue | Consumer |
|---|---|---|---|---|
| `tr.commands` | direct | `inventory` | `inventory.commands` | inventory-service |
| `tr.commands` | direct | `payment` | `payment.commands` | payment-service |
| `tr.replies` | direct | `order` | `order.saga-replies` | order-service (Saga orchestrator) |
| `tr.events` | topic | `inventory.#` | `order.saga-events` | order-service (Saga orchestrator) |
| `tr.dlx` | direct | `<queue name>` | `<queue name>.dlq` | none (inspected / replayed by an administrator) |
| `tr.notify` | fanout | – | one exclusive, auto-deleted queue per order-service replica | order-service: wakes HTTP requests waiting for an order (a hint only; transient; not part of the Saga's reliability) |

All work queues are **quorum queues**, durable, with `x-delivery-limit = 5` and `x-dead-letter-exchange = tr.dlx` (routing key = queue name). A message that keeps failing is moved to its `.dlq` by the broker. Delayed retry queues and the replay tool are backlog (FR-10).

## Delivery rules

* Messages are published **only from a committed outbox row**, persistent (`delivery_mode = 2`), with **publisher confirms**. A row is marked published only after the broker confirmed it.
* Consumers use **manual acknowledgement**, prefetch 10. A message is acknowledged only **after** the consumer's database transaction (business change + inbox row + any outbox rows) committed.
* Delivery is **at-least-once**. The consumer's `inbox` table (primary key `message_id`) makes a redelivered message have no second effect.
* A command re-sent by the orchestrator after a timeout gets a **new** `message_id` (attempt number changes); the participant's operation is idempotent by `order_id`, so it returns the same result.

## Envelope (AMQP properties + JSON body)

| AMQP property | Value |
|---|---|
| `message_id` | `<saga_id>:<step>:<attempt>` for commands; `<command message_id>:reply` for replies; `<source>:<uuid>` for events |
| `correlation_id` | `saga_id` (= `order_id`) |
| `type` | message type, e.g. `ReserveSeat` |
| `content_type` | `application/json` |
| `delivery_mode` | 2 (persistent) |
| header `x-request-id` | HTTP request ID that started the flow (for log correlation) |

Every body contains `"saga_id"`, `"step"` and `"attempt"` (commands and replies) so that the orchestrator can ignore late or out-of-order replies.

## Commands (`tr.commands`)

| Type | To | Body | Status |
|---|---|---|---|
| `ReserveSeat` | inventory | `{saga_id, step: "RESERVE", attempt, order_id, username, event_id, section, seat_no \| null, best_available, hold_seconds}` | implemented |
| `ReleaseSeat` | inventory | `{saga_id, step: "RELEASE", attempt, order_id, event_id, section, seat_no}` | implemented |
| `LockSeatForPayment` | inventory | `{saga_id, step: "LOCK", attempt, order_id, event_id, section, seat_no}` | implemented (FR-05) |
| `ConfirmSeat` | inventory | `{saga_id, step: "CONFIRM", attempt, order_id, event_id, section, seat_no}` | implemented (FR-05) |
| `AuthorisePayment` | payment | `{saga_id, step: "AUTHORISE", attempt, order_id, payment_key, amount_cents, payment_method, username}` | implemented (FR-05) |
| `VoidPayment` | payment | `{saga_id, step: "VOID", attempt, order_id, payment_key}` | implemented (FR-05) |

## Replies (`tr.replies`, routing key `order`)

| Type | Body (besides `saga_id, step, attempt, order_id`) | Status |
|---|---|---|
| `SeatReserved` | `{seat_no, expires_at}` | implemented |
| `SeatUnavailable` | `{reason}` | implemented |
| `SeatReleased` | `{released: bool}` (`false` = the seat was no longer held by this order; still a success) | implemented |
| `CommandRejected` | `{reason}` – e.g. `NOT_IMPLEMENTED`, `INVALID_COMMAND` | implemented |
| `SeatLocked` | `{seat_no, amount_cents}` (price read by inventory) | implemented |
| `SeatLockFailed` | `{reason: "HOLD_EXPIRED"}` | implemented |
| `SeatConfirmed` | `{seat_no}` | implemented |
| `ConfirmFailed` | `{reason}` – seat not PAYING for this order (permanent) | implemented |
| `PaymentAuthorised`, `PaymentDeclined`, `PaymentUnknown`, `PaymentVoided` | `{payment_key, status}` (+ `reason` for PaymentUnknown) | implemented |

## Events (`tr.events`)

| Type | Routing key | Body | Status |
|---|---|---|---|
| `HoldExpired` | `inventory.hold_expired` | `{order_id, event_id, section, seat_no, expired_at}` | implemented |

## Example

```json
{
  "saga_id": "0f6b9c1e-6f0e-4b8e-9b8a-2f6c1f1b6a11",
  "step": "RESERVE",
  "attempt": 1,
  "order_id": "0f6b9c1e-6f0e-4b8e-9b8a-2f6c1f1b6a11",
  "username": "buyer_001",
  "event_id": "5b2f0a7e-1d1c-4c55-8a37-2f0c4d1c9e10",
  "section": "A",
  "seat_no": 17,
  "best_available": false,
  "hold_seconds": 120
}
```
