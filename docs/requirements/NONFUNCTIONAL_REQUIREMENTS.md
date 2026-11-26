# Non-Functional Requirements

**Source:** Phase 1 report, Tables B-2 … B-9 (41 NFRs). IDs and intent are unchanged. Where the Phase 1 target named a Cassandra mechanism, the wording is adapted to CockroachDB and marked **†** – see §2. No target was weakened without saying so.
**Statuses:** *Finished* · *In progress* · *Not started*. **Phase 2:** ✔ in scope · ◐ stretch · – later.

| | Count |
|---|---|
| Total | 41 |
| Finished | 21 |
| Completion | **51.2 %** (Phase 2 minimum: 21 ≈ 51 %) |

## 1. Requirements

### Safety (SAF) – nothing bad ever happens

| ID | Requirement | Acceptance criteria | MC | Component | P2 | Status |
|---|---|---|---|---|---|---|
| SAF-1 | No overselling | 0 double-sold seats in every test, incl. one DB node crashed and maximum contention | 4, 6 | inventory-service | ✔ | Finished |
| SAF-2 | No false confirmation † | 0 CONFIRMED orders without a SOLD seat with the same token **and** an AUTHORISED payment (audit across the three databases), incl. injected timeouts | 6, 7 | Saga, audit | ✔ | Not started |
| SAF-3 | Hold ownership | 100 % of confirm/release attempts with a foreign or expired hold rejected | 6, 7 | inventory, order API | ✔ | Not started |
| SAF-4 | Unique usernames | 100 concurrent registrations of one name → exactly 1 succeeds | 6 | order-service Auth | ✔ | Finished |
| SAF-5 | Idempotency | 0 duplicate orders, holds, bookings or charges when every request is sent twice and messages are redelivered | 2, 7 | idempotency keys, inbox | ✔ | In progress |
| SAF-6 | KV consistency contract † | 0 stale reads after an acknowledged PUT/DELETE; conditional PUT with a version never loses an update | 1, 6 | KV module | ✔ | Not started |

### Liveness (LIV) – something good eventually happens

| ID | Requirement | Acceptance criteria | MC | Component | P2 | Status |
|---|---|---|---|---|---|---|
| LIV-1 | Holds expire | 100 % of abandoned holds released within 120 s + 5 s | 5 | inventory sweeper, Saga | ✔ | Finished |
| LIV-2 | Every request terminates † | Response within 5 s for 100 % of requests: success, a specific error, or "outcome unknown, retry with the same key"; no failure reported only because a commit was ambiguous (40003) | 5, 7 | API, `run_txn` | ✔ | In progress |
| LIV-3 | Progress under contention | All 500 seats held within 30 s of the sale opening (1,000 buyers) | 3 | inventory, range splits | ✔ | Finished |
| LIV-4 | Replica convergence † | A restarted CockroachDB node catches up (Raft log or snapshot) and the cluster reports 0 under-replicated ranges | 4, 5 | CockroachDB | – | Finished |
| LIV-5 | Bookings are recorded † | 100 % of CONFIRMED orders appear in the buyer's orders within 5 s, incl. after a crash and redelivery | 2, 7 | Saga, outbox | ✔ | Not started |

### Performance (PERF)

| ID | Requirement | Acceptance criteria | MC | Component | P2 | Status |
|---|---|---|---|---|---|---|
| PERF-1 | Browsing latency | p95 ≤ 100 ms at 200 req/s | 3, 6 | inventory Catalog | ✔ | In progress |
| PERF-2 | Hold latency † | p95 ≤ 250 ms, p99 ≤ 600 ms at 200 hold attempts/s over 10 sections (API → outbox → inventory transaction → reply → API) | 2, 3 | order API, Saga, inventory | ✔ | In progress |
| PERF-3 | Confirmation latency | p95 ≤ 400 ms with 100 ms mock payment delay | 2, 9 | Saga, payment | ✔ | Not started |
| PERF-4 | Technical error rate | < 1 % timeouts/5xx during a flash sale (business and 429 rejections excluded) | 5, 10 | all | – | Finished |
| PERF-5 | Queue-aware load shedding | 429 within 100 ms; 0 accepted commands lost; confirm/release p95 ≤ 400 ms during overload | 2, 10 | Admission Control | ✔ | Not started |

### Scalability (SCL)

| ID | Requirement | Acceptance criteria | MC | Component | P2 | Status |
|---|---|---|---|---|---|---|
| SCL-1 | Stateless tiers scale horizontally | 1 → 3 instances per service by configuration only; 0 failed requests caused by scaling | 2 | all services, NGINX | ✔ | Finished |
| SCL-2 | Contention-aware partitioning † | ≤ 50 seats per range (one range per section); 10 sections sustain ≥ 3× the hold throughput of one section | 3 | range splits | – | In progress |
| SCL-3 | Data-tier elasticity | A 4th CockroachDB node joins without downtime or application change | 3, 4 | CockroachDB | – | Finished |
| SCL-4 | Independent events do not interfere | PERF-2 still met with 3 events on sale at once | 3 | inventory | – | In progress |

### Availability (AVL)

| ID | Requirement | Acceptance criteria | MC | Component | P2 | Status |
|---|---|---|---|---|---|---|
| AVL-1 | One DB node down is transparent † | ≥ 99 % request success while any 1 of 3 CockroachDB nodes is down; SAF-1 holds | 4, 6 | CockroachDB, driver | ✔ | Finished |
| AVL-2 | Controlled degradation with 2 of 3 nodes down | **Original target kept:** browsing ≥ 99 % success; new holds and confirms rejected within 1 s ("sales paused"); accepted work retried, then DLQ; sales resume within 30 s after a node returns. Browsing part depends on AD-18 (to verify); if impossible it is reported **not met** | 6, 10 | Catalog, Saga | ✔ (risk) | In progress |
| AVL-3 | Redundant tiers | No single service-instance or CockroachDB failure stops sales; NGINX and single broker restart within 30 s (stated limitation) | 4, 5 | all | – | Finished |
| AVL-4 | Rolling maintenance | Restart every node and instance one at a time with ≥ 99 % success | 4, 5 | all | – | Finished |

### Fault tolerance (FT)

| ID | Requirement | Acceptance criteria | MC | Component | P2 | Status |
|---|---|---|---|---|---|---|
| FT-1 | Tolerated failures † | f = 1 of n = 3 CockroachDB nodes crashed or partitioned without losing safety or availability; f = 2 without losing safety | 4, 5 | CockroachDB, all | ✔ | Finished |
| FT-2 | Failure detection † | Writes resume within 10 s after a node crash (Raft leader election + lease transfer); the connection pool skips a dead node after a 2 s connect timeout | 5 | CockroachDB, pool | ✔ | Finished |
| FT-3 | Timeouts and safe retries | Driver timeout 2 s; ≤ 3 client attempts with backoff + jitter and the same idempotency key; no transaction re-executed before an ambiguous outcome is resolved | 5, 7 | `run_txn`, client | – | Finished |
| FT-4 | Instance crash loses nothing | API traffic moved within 10 s; a crashed instance's unacknowledged messages processed by another instance | 2, 5 | NGINX, RabbitMQ | ✔ | Finished |
| FT-5 | Payment failure contained | Breaker opens after 5 consecutive failures for 30 s, then probes; fails fast (< 100 ms); 0 seats sold without authorised payment | 9 | payment-service | ✔ | Not started |
| FT-6 | Durable at-least-once processing † | A message is published only from a committed outbox row and counted as sent only after the publisher confirm; acknowledged only after the consumer's transaction commits; 0 lost committed messages | 2, 5, 7 | outbox, inbox | ✔ | Finished |
| FT-7 | Bounded retries and DLQ | ≤ 5 delivery attempts with backoff; poison or exhausted messages moved to the DLQ with reason and attempt count before acknowledgement; replay idempotent | 5, 8 | messaging library | ✔ | Not started |

### Security (SEC)

| ID | Requirement | Acceptance criteria | MC | Component | P2 | Status |
|---|---|---|---|---|---|---|
| SEC-1 | Authentication of every state-changing request | 100 % unauthenticated requests rejected (401); bcrypt cost 12; tokens expire after 30 min | 1 | all services | ✔ | Finished |
| SEC-2 | Role and namespace authorisation | 100 % of cross-role and foreign-namespace requests rejected (403) | 1 | all services | ✔ | In progress |
| SEC-3 | Least-privilege database access † | CockroachDB secure mode; one SQL user per service with privileges only on its own database; no root use by applications | 1, 4 | CockroachDB | – | Not started |
| SEC-4 | Minimal exposure | TLS 1.2+; only the entry port reachable from outside the host; DB, broker and monitoring internal or localhost only; no default credentials | 1, 2 | NGINX, Compose | – | Not started |
| SEC-5 | Abuse resistance | 10 req/s per client, burst 20 (429); validated inputs; parameterised SQL only | 10 | NGINX, services | – | Not started |

### Maintainability (MNT)

| ID | Requirement | Acceptance criteria | MC | Component | P2 | Status |
|---|---|---|---|---|---|---|
| MNT-1 | One-command deployment | One command starts all components, schema and queues within 10 min on a clean host | 4 | Compose | ✔ | Finished |
| MNT-2 | Modularity and configurability | Timeouts, retry limits, high-water mark and similar settings in one configuration file per deployment (`.env`) | 6 | all | ◐ | Finished |
| MNT-3 | Schema as code | Numbered, idempotent SQL migrations applied automatically | 1, 3 | migrations | ◐ | Finished |
| MNT-4 | Observability | JSON logs with request/saga IDs; metrics for latency, transaction retries, queue depth, retries, DLQ size, rejections, breaker state; node status within 15 s | 5, 8, 10 | Prometheus, Grafana | ◐ | In progress |
| MNT-5 | Automated testing | ≥ 80 % line coverage of inventory seat logic and the messaging library; scripted race and failure experiments | 6, 7 | tests | ✔ | Finished |

## 2. Wording adapted from Cassandra to CockroachDB (†)

| ID | Phase 1 wording | New wording | Reason | Target weaker? |
|---|---|---|---|---|
| SAF-2 | "matching SOLD row (read at SERIAL)" | SOLD seat + AUTHORISED payment, audited | SERIAL is a Cassandra level; the Saga spans three databases | No (stricter) |
| SAF-6 | LOCAL_QUORUM; concurrent PUTs by last-write-wins | strong read after ack; version check prevents lost updates | CockroachDB reads are not stale; LWW on clocks removed | No (stricter) |
| LIV-2 | "because an LWT timed out" | "because a commit was ambiguous (40003)" | equivalent uncertain-outcome case | No |
| LIV-4 | hint replay < 3 h, repair within gc_grace_seconds | Raft catch-up, 0 under-replicated ranges | hints and repair are Cassandra mechanisms | No |
| LIV-5 | "appear in my tickets" | "appear in the buyer's orders" | same meaning; tickets are confirmed orders | No |
| PERF-2 | "publish, one LWT, correlated reply" | "outbox, one transaction, correlated reply" | mechanism change only | No |
| SCL-2 | "≤ 50 seats per partition" | "≤ 50 seats per range" | range partitioning instead of hash partitions | No |
| AVL-1, FT-1 | Cassandra nodes | CockroachDB nodes | database change | No |
| FT-2 | gossip + phi-accrual, 20 s | Raft election + lease transfer, 10 s | different detector | No (stricter) |
| FT-6 | "accepted only after publisher confirm" | outbox row committed first, then publisher confirm | outbox pattern | No (stronger) |
| SEC-3 | Cassandra roles on keyspace `ticketrace` | CockroachDB users per service database | database change | No |
| AVL-2 | – | unchanged; outcome depends on AD-18 | – | **No – reported not met if impossible** |
