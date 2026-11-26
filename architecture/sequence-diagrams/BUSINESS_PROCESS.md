# Business Process – Ticket Purchase Lifecycle (TARGET STATE)

## Actors, entities and rules

| Item | Content |
|---|---|
| **Actors** | Buyer, Event Organizer, Test Operator, Administrator; external Payment Provider |
| **Entities** | User, Event, Section, Seat, Order, Saga, Payment, KV entry |
| **Data ownership** | order-service: users, orders, sagas, KV · inventory-service: events, sections, seats · payment-service: payments |
| **Business rules** | A seat is held for at most 120 s · one hold = one seat · a seat can be bought only by its holder · payment is authorised before the seat is sold · a declined or failed purchase frees the seat · sales close for new holds under overload (429) |

## Lifecycle

```mermaid
flowchart TD
    start(["Buyer opens the app"]) --> browse["Browse events and seat map<br/>GET /events, GET /events/{id}/seats"]
    browse --> hold["Request a hold<br/>POST /orders + Idempotency-Key"]
    hold --> admit{"Admission control:<br/>queue below high-water mark?"}
    admit -- no --> busy(["429 SALES_BUSY - try later"])
    admit -- yes --> reserve{"Seat free?<br/>(inventory, serializable UPDATE)"}
    reserve -- no --> rejected(["Order REJECTED - 409, offer another seat"])
    reserve -- yes --> held["Order HELD - 120 s timer"]
    held --> choice{"Buyer action within 120 s?"}
    choice -- release --> releasing["Saga RELEASING"] --> cancelled(["Order CANCELLED, seat AVAILABLE"])
    choice -- nothing --> expired(["Order EXPIRED, seat AVAILABLE"])
    choice -- confirm --> lock{"Seat still HELD by me<br/>and not expired?"}
    lock -- no --> expired
    lock -- yes --> paying["Seat PAYING, order PAYING"]
    paying --> auth{"Payment outcome"}
    auth -- declined / breaker open --> releasing
    auth -- unknown --> recheck["Query status by key, retry with same key"]
    recheck --> auth
    recheck -- still unknown after retries --> voiding["Void payment"] --> releasing
    auth -- authorised --> confirm{"Seat PAYING to SOLD"}
    confirm -- ok --> done(["Order CONFIRMED - ticket issued"])
    confirm -- transient failure --> confirm
    confirm -- permanent failure --> voiding
    releasing -- compensation keeps failing --> review(["UNDER_REVIEW - admin replays from DLQ"])
```
