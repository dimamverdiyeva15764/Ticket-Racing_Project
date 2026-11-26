# Backlog – requirements not finished in the Phase 2 baseline

**Not assigned to anyone yet** – the team will plan these after Phase 2. Definitions and acceptance criteria: `docs/requirements/`. Design: `docs/design/SAGA.md`, `architecture/final-target-architecture/`.

## Functional (6)

| ID | Requirement | What exists already | What is missing |
|---|---|---|---|
| FR-05 | Confirm with payment, issue ticket | Saga states and messages designed and in the contracts; payment-service + provider mock running as stubs; `POST /orders/{id}/confirm` returns 501 | Saga steps LOCKING → AUTHORISING → CONFIRMING, compensations VOIDING/RELEASING, payment handler with circuit breaker |
| FR-07 | My tickets, sales summary | orders table indexed by user | `GET /orders?mine=true`, `GET /events/{id}/summary` |
| FR-08 | Replicated KV service | tables `kv_namespaces`, `kv_entries` | `/kv/{namespace}/{key}` endpoints with If-Match versions |
| FR-10 | Retries with backoff, DLQ, audited replay | quorum queues with delivery limit 5 and DLQs; poison messages already go to the DLQ | delayed retry queues 1 s / 5 s / 25 s, `dlq_replay` tool writing `dlq_replays` |
| FR-11 | Load shedding on holds | queue depth and outbox backlog metrics | admission control returning 429 above the high-water mark |
| FR-12 | Flash-sale simulator + health view | load generator, audit tool, Prometheus | Grafana dashboards / health view |

## Non-functional (20 = 41 − 21 finished)

| ID | Status | Why / what is missing |
|---|---|---|
| LIV-2 | measured, NOT met | worst responses 6–26 s under a 1,000-buyer burst (target 5 s) |
| PERF-1 | measured, NOT met | p95 inconsistent on the laptop (8 ms to 19 s at 200 req/s) |
| PERF-2, SCL-4 | measured, NOT met | at 200 holds/s p95 ≈ 85 s – above the single-laptop capacity (each hold commits ~12 replicated rows) |
| SCL-2 | measured, NOT met | ratio 4.3 and 3.8, but 2.1 in the third run (target ≥ 3) |
| AVL-2 | measured, NOT met | with 2 nodes down holds fail fast and safely, but browsing also fails (needs stale reads, AD-18) |
| SAF-2, SAF-3, LIV-5, PERF-3, FT-5 | not started | depend on FR-05 (payment, confirmation, circuit breaker) |
| SAF-5 | partly | holds and redelivered commands verified idempotent; bookings and charges do not exist until FR-05 |
| SAF-6 | not started | depends on FR-08 |
| PERF-5, FT-7 | not started | depend on FR-11 / FR-10 |
| SEC-2 | partly | roles verified (403); namespace authorisation needs FR-08 |
| SEC-3, SEC-4, SEC-5 | not started | secure mode + per-service DB users, TLS, rate limits |
| MNT-4 | partly | JSON logs with request IDs, Prometheus metrics; dashboards and breaker metric missing |
