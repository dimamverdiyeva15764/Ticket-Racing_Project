# TicketRace HTTP API — contract used by the web frontend

All requests go through the NGINX gateway (`http://localhost:8080`). The frontend dev/preview server
proxies `/api/*` to the gateway and strips the `/api` prefix, so the browser calls e.g. `/api/events`.

## Conventions

- JSON in and out. Money is always integer **cents** (`price_cents`, `amount_cents`); display as `$12.50`.
- Auth: `Authorization: Bearer <access_token>`. The token is an HS256 JWT; its payload has
  `sub` (username), `role` (`buyer` | `organizer`), `exp` (unix seconds). The frontend may decode the
  payload (base64url) to read `sub`/`role`/`exp`; it must not trust it for security.
- Error body (every 4xx/5xx): `{"error": "<CODE>", "message": "<text>", "request_id": "<id>"}`.
- Write operations on orders need header `Idempotency-Key: <uuid v4>`. A retry of the *same* user action
  must reuse the same key (e.g. keep the key until a final answer arrives).
- `503 SALES_PAUSED` = database briefly unavailable, nothing changed, retry with same key.

## Auth (order-service)

| Method | Path | Body | Success | Errors |
|---|---|---|---|---|
| POST | `/auth/register` | `{username: ^[a-z0-9_]{3,32}$, password: 8..128 chars, role: "buyer" \| "organizer"}` | 201 `{username, role}` | 409 `USERNAME_TAKEN`, 422 `VALIDATION_ERROR` |
| POST | `/auth/login` | `{username, password}` | 200 `{access_token, token_type, expires_in}` | 401 `INVALID_CREDENTIALS` |

Token lifetime 1800 s. On 401 `TOKEN_EXPIRED`/`UNAUTHENTICATED` the frontend logs out and asks to sign in again.

## Events (inventory-service) — public reads

`GET /events` → array of
```json
{
  "event_id": "uuid", "name": "string", "venue": "string|null",
  "description": "string|null", "category": "concert|sports|theatre|comedy|conference|festival|other|null",
  "image_url": "https URL|null", "created_by": "organizer username",
  "starts_at": "ISO-8601", "sale_opens_at": "ISO-8601",
  "sections": [ {"section": "A", "seat_count": 40, "price_cents": 4500,
                 "available": 31, "held": 2, "sold": 7} ]
}
```
`available`/`held`/`sold` are live counts from the seat table (held includes seats being paid for).

`GET /events/{event_id}` → one event object as above. 404 `NOT_FOUND`.

`GET /events/{event_id}/seats?section=A` → `{event_id, section, seats: [{seat_no, status: "AVAILABLE"|"HELD"|"SOLD"}]}`.
At most 50 seats per section, numbered from 1.

## Events — organizer

`POST /events` (role organizer) body:
```json
{ "name": "1..200", "venue": "0..200|null", "description": "0..2000|null",
  "category": "one of the categories above|null", "image_url": "https://...|null",
  "starts_at": "ISO-8601 with timezone", "sale_opens_at": "ISO-8601 with timezone",
  "sections": [ {"section": "^[A-Za-z0-9_-]{1,16}$", "seat_count": 1..50, "price_cents": >=0} ] }
```
1..20 sections, unique names. → 201 `{event_id, ranges_split}`. 403 if not organizer, 422 on validation.
There is no edit/delete of events in the backend.

## Orders (order-service) — role buyer

One order = one seat. Buying several tickets = several orders (one hold per seat).

Order object:
```json
{ "order_id": "uuid", "status": "PENDING|HELD|PAYING|CONFIRMED|REJECTED|CANCELLED|EXPIRED|UNDER_REVIEW",
  "event_id": "uuid", "section": "A", "seat_no": 7, "expires_at": "ISO-8601|null",
  "reason": "string|null", "amount_cents": 4500, "payment_method": "pm_card_visa|null",
  "created_at": "ISO-8601", "updated_at": "ISO-8601" }
```
`amount_cents` is filled by the backend when payment starts (price comes from inventory, never from the client).

| Method | Path | Headers / body | Result |
|---|---|---|---|
| POST | `/orders` | Idempotency-Key; `{event_id, section, seat_no}` **or** `{event_id, section, best_available: true}` | 200 order `HELD` (seat held until `expires_at`, 120 s); 409 `SEAT_UNAVAILABLE` (message has the reason); 202 order `PENDING` (still working — poll `GET /orders/{id}`) |
| GET | `/orders` | – | 200 array of the caller's orders, newest first (max 100) |
| GET | `/orders/{id}` | – | 200 order; 403 not yours; 404 |
| DELETE | `/orders/{id}` | Idempotency-Key | 200 order `CANCELLED` (release the hold); 409 `NOT_RELEASABLE` if not HELD |
| POST | `/orders/{id}/confirm` | Idempotency-Key; `{payment_method}` | pay for a HELD order. 200 order `CONFIRMED`; 200 order `CANCELLED` with `reason: "PAYMENT_DECLINED"`; 200 order `EXPIRED`; 202 order `PAYING` (still processing — poll `GET /orders/{id}` every 1 s until final); 409 `NOT_CONFIRMABLE` (e.g. hold already expired); 422 bad payment_method |

Supported `payment_method` values (simulated payment provider, test mode — no real card data ever):
- `pm_card_visa` — Test Visa •••• 4242, approves
- `pm_card_mastercard` — Test Mastercard •••• 4444, approves
- `pm_card_declined` — Test card •••• 0002, always declined (to demonstrate failure handling)

Final statuses: CONFIRMED, REJECTED, CANCELLED, EXPIRED, UNDER_REVIEW. While `PAYING` the seat shows as HELD.

## Payments (payment-service) — role buyer

`GET /payments` → array (newest first, max 100) of the caller's payments:
```json
{ "payment_key": "uuid (= order_id)", "order_id": "uuid", "amount_cents": 4500,
  "status": "PENDING|AUTHORISED|DECLINED|UNKNOWN|VOIDED", "payment_method": "pm_card_visa",
  "created_at": "ISO-8601", "updated_at": "ISO-8601" }
```

## Not supported by the backend (show as unavailable, do not fake)

- Refunds after a CONFIRMED purchase, event editing/deletion, admin user role, payment monitoring across all users.
