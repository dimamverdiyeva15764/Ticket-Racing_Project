# Error Contract

Every error response has the body

```json
{"error": "SEAT_UNAVAILABLE", "message": "human readable text", "request_id": "…"}
```

`request_id` is taken from the `X-Request-ID` header if the client sent one, otherwise generated; it appears in every log line of that request.

| Code | HTTP | Meaning | Status |
|---|---|---|---|
| `VALIDATION_ERROR` | 422 | Request body or parameters invalid | implemented |
| `IDEMPOTENCY_KEY_MISSING` | 400 | `Idempotency-Key` header missing or not a UUID | implemented |
| `IDEMPOTENCY_KEY_REUSED` | 422 | Same key used before with a different request body | implemented |
| `UNAUTHENTICATED` | 401 | No token, invalid token | implemented |
| `TOKEN_EXPIRED` | 401 | Token older than 30 min | implemented |
| `INVALID_CREDENTIALS` | 401 | Wrong username or password | implemented |
| `FORBIDDEN` | 403 | Wrong role, or not the owner of the order | implemented |
| `NOT_FOUND` | 404 | Unknown event, section or order | implemented |
| `USERNAME_TAKEN` | 409 | Registration with an existing username | implemented |
| `SEAT_UNAVAILABLE` | 409 | Seat held or sold by someone else; no seat free for best-available | implemented |
| `NOT_RELEASABLE` | 409 | Order is not in a state that can be released | implemented |
| `SALES_PAUSED` | 503 | Database unavailable (e.g. no quorum) – nothing was written | implemented |
| `OUTCOME_PENDING` | 202 | Not decided within 5 s; poll the order or retry with the same key (not an error body – a normal 202 order body) | implemented |
| `INTERNAL_ERROR` | 500 | Unexpected error | implemented |
| `NOT_IMPLEMENTED` | 501 | Endpoint defined in the contract but in the backlog | implemented |
| `SALES_BUSY` | 429 | Admission control rejected a new hold | backlog (FR-11) |
| `RATE_LIMITED` | 429 | Per-client rate limit at NGINX | backlog (SEC-5) |
| `HOLD_EXPIRED` | 409 | Confirm after the hold expired | backlog (FR-05) |
| `PAYMENT_DECLINED` | 402 | Payment provider declined | backlog (FR-05) |
| `PAYMENT_UNAVAILABLE` | 503 | Provider down / circuit breaker open | backlog (FR-05) |
| `VERSION_MISMATCH` | 412 | KV conditional write conflict | backlog (FR-08) |

Business outcomes (seat taken, declined) are **not** technical errors: they are excluded from the error-rate NFR (PERF-4).
