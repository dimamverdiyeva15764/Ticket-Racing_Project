# Architectural Decisions (AD)

Each decision states the problem, the choice, the alternatives considered, the consequences and the requirements it serves. Status: **Accepted** = agreed design; **Proposed** = needs team agreement at Gate 1; **To verify** = depends on a fact we must confirm against official documentation or an experiment.

| ID | Decision | Status |
|---|---|---|
| AD-01 | CockroachDB is the only database of record | Accepted |
| AD-02 | Three services, each owning its own database inside one CockroachDB cluster | Proposed |
| AD-03 | Orchestrated Saga, orchestrator inside order-service | Proposed |
| AD-04 | Transactional Outbox and Inbox for every service-to-service message | Proposed |
| AD-05 | RabbitMQ topology: commands, replies, events, retry queues, DLQ | Proposed |
| AD-06 | Idempotency keys at the API; `order_id` reused as hold token, payment key and Saga ID | Proposed |
| AD-07 | Seat state machine AVAILABLE → HELD → PAYING → SOLD; expiry by timestamp check + sweeper | Accepted |
| AD-08 | One range per (event, section) via explicit range splits | Accepted |
| AD-09 | One transaction helper `run_txn` with bounded retries; never an external call inside it | Accepted |
| AD-10 | Payment = authorise / void, behind a circuit breaker, outside any DB transaction | Accepted |
| AD-11 | Load shedding on the hold path (admission control) | Accepted |
| AD-12 | One NGINX entry point; JWT verified independently by every service | Accepted |
| AD-13 | Cluster sizing: two deployment profiles | Proposed |
| AD-14 | No cache | Accepted |
| AD-15 | Raw SQL, no ORM | Accepted |
| AD-16 | Observability: Prometheus, Grafana, JSON logs with correlation IDs; no distributed tracing in Phase 2 | Proposed |
| AD-17 | Lab security posture: CockroachDB insecure mode, no TLS | Accepted (stated limitation) |
| AD-18 | Browsing when the database has lost quorum | To verify |

---

## AD-01 CockroachDB is the only database of record

**Problem.** The core invariant is *a seat is sold at most once*. In Phase 1 this relied on Cassandra lightweight transactions (Paxos per partition) for seats, but other data used weaker levels (`LOCAL_ONE`, last-write-wins). Writing a seat, a booking and a payment record **together** was impossible in one Cassandra operation.

**Decision.** Use CockroachDB: distributed SQL with serializable ACID transactions, data split into ranges, each range replicated by its own Raft group.

**Alternatives.** Cassandra with LWT (works per partition, no multi-row atomicity, many consistency levels to defend); PostgreSQL with streaming replication (single primary, manual failover, not a distributed database); MongoDB (majority writes, multi-document transactions available, but weaker default story for our use case).

**Consequences.** + one consistency model (serializable); + multi-row atomic transactions inside a service; + automatic failover by Raft. − transactions can be asked to retry (SQLSTATE 40001) and commits can be ambiguous (40003) – our code must handle both (AD-09); − with no quorum, affected ranges become unavailable (CP).

**Correction to a common misunderstanding.** Cassandra is *not* "eventual consistency only": with `QUORUM` reads and writes (R + W > N) reads see the latest acknowledged write, and LWTs give linearizable compare-and-set on one partition via Paxos. What Cassandra lacks for us is atomic multi-row, multi-table transactions and a single consistency model.

**Serves.** SAF-1, SAF-2, SAF-4, SAF-6, AVL-1, FT-1, MC-4, MC-6.

## AD-02 Three services with their own databases

**Problem.** The instructor asked us to study the Saga pattern. A Saga is only *needed* when a business transaction spans components that cannot share one ACID transaction. If everything lives in one service and one database, a Saga is artificial.

**Decision.**

| Service | Owns database | Responsibility |
|---|---|---|
| **order-service** | `orders_db` | Users and login, orders, the Saga orchestrator, the KV service |
| **inventory-service** | `inventory_db` | Events, sections, seats; the only authority on seat ownership |
| **payment-service** | `payments_db` | Payment records; the only component that talks to the external payment provider |

All three databases live in **one** CockroachDB cluster. Each service connects only to its own database; no query joins across databases. This is *logical* data ownership (database-per-service pattern) with shared infrastructure.

**Why exactly these three.** Each has its own data, its own invariants and its own failure mode: inventory protects "no double sale", payment protects "no lost or duplicated charge" and faces an unreliable external system, orders coordinate. Splitting further (separate auth service, separate event catalog service) would add network hops without new data boundaries.

**Alternatives.** One service + one worker (Phase 2 draft): simpler, but the Saga would only wrap one external call. Five or more microservices: more to explain, no new invariant protected.

**Consequences.** + the Saga is genuine (three data owners + an external system); + each service can fail independently, which gives realistic failure scenarios. − a purchase now crosses several messages; − no cross-service joins (the audit tool reads all three databases separately).

**Serves.** FR-04, FR-05, FR-09, SAF-2, SAF-5, LIV-5, SCL-1, bonus B1.

## AD-03 Orchestrated Saga inside order-service

**Problem.** A purchase changes state in three places (order, seat, payment) and calls an external provider. There is no atomic commit across them.

**Decision.** An orchestrator component inside order-service owns the purchase workflow. It stores the Saga state in `orders_db` and sends commands to inventory-service and payment-service; they reply. Details: [`SAGA.md`](SAGA.md).

**Alternatives.** Choreography (each service reacts to the previous one's events) – no single place shows the state of a purchase, harder to explain and to recover. Two-phase commit across services – blocking, needs every participant (including the external payment provider) to support prepare/commit, which a payment provider does not. One database transaction across all three databases – technically possible inside one CockroachDB cluster, but it cannot include the external payment call, so it does not solve the real problem.

**Consequences.** + one readable state machine; + recovery after a crash is a query on the `sagas` table. − the orchestrator is a central component (mitigated: it is stateless code over persistent state and runs in two replicas).

**Serves.** FR-05, FR-06, SAF-2, LIV-2, LIV-5, MC-5, bonus B1.

## AD-04 Transactional Outbox and Inbox

**Problem.** "Write to the database, then publish to RabbitMQ" can fail between the two steps: the change is committed but no message is ever sent (or the reverse). Consumers can receive the same message twice (at-least-once delivery).

**Decision.**
* **Outbox:** a service writes the message it wants to send into its own `outbox` table **in the same transaction** as its business change. A relay task publishes unsent rows with publisher confirms and then marks them sent.
* **Inbox:** a consumer inserts the incoming `message_id` into its `inbox` table **in the same transaction** as the business change. A duplicate message hits the primary key and is skipped. The message is acknowledged only after the transaction commits.

**Alternatives.** CockroachDB changefeeds (CDC) on the outbox table – a built-in feature, so it would not count as our work and is harder to explain; publish-then-commit – loses or invents messages on crashes.

**Latency.** Right after a transaction that wrote outbox rows commits, the service wakes its relay in-process, so messages normally leave within milliseconds. The relay also polls every 500 ms as a safety net, which catches rows left behind by a crash. Without the wake-up, each hop of the purchase would wait for a poll and PERF-2 (hold p95 ≤ 250 ms) could not be met.

**Consequences.** + no lost messages after a commit; + duplicates have no effect ("effectively once", **not** exactly-once delivery); − after a crash, delivery waits up to one poll interval; − the relay may publish a row twice after a crash, which the inbox absorbs.

**Serves.** FR-09, SAF-5, LIV-5, FT-4, FT-6, MC-2, MC-7, bonus B1.

## AD-05 RabbitMQ topology

| Exchange | Type | Routing key → queue | Purpose |
|---|---|---|---|
| `tr.commands` | direct | `inventory` → `inventory.commands`; `payment` → `payment.commands` | Saga commands |
| `tr.replies` | direct | `order` → `order.saga-replies` | Replies to the orchestrator |
| `tr.events` | topic | `inventory.hold_expired` → `order.saga-events` | Facts the orchestrator reacts to |
| `tr.retry` | direct | `<queue>.retry.1s/5s/25s` (TTL, dead-letter back to the original queue) | Delayed retries |
| `tr.dlx` | direct | `<queue>` → `<queue>.dlq` | Dead-letter queues |

Work queues are **quorum queues** with a delivery limit of 5. Messages are persistent; publishers use confirms; consumers use manual acknowledgements and a prefetch of 10. With one broker (presentation profile), a quorum queue has one member and gives no replication – that is the stated single point of failure; the extended profile runs three brokers.

**Serves.** FR-09, FR-10, FT-6, FT-7, MC-2, MC-8.

## AD-06 Idempotency at every boundary

| Boundary | Key | Mechanism |
|---|---|---|
| Client → order-service | `Idempotency-Key` header (UUID) | Table `idempotency_keys`, primary key (username, key), stores a hash of the request and the stored response. Same key + same body → same response. Same key + different body → HTTP 422. Two replicas receiving the same key at the same moment: one INSERT wins, the other gets a duplicate-key error and returns the stored result. |
| Order → Saga | `order_id` = `saga_id` | One Saga per order (primary key). |
| Saga → inventory / payment | `message_id` = `<saga_id>:<step>` | Same command re-sent after a timeout has the same ID; receiver's inbox skips it. |
| Inventory seat operations | hold token = `order_id` | A repeated hold finds the seat already held by this token and reports success. |
| Payment provider | payment key = `order_id` | Provider returns the first result for a key; void is final. |
| Compensations | same keys | Releasing an already released seat, or voiding an already voided payment, returns success without a second effect. |

**Serves.** SAF-5, MC-7, FR-09.

## AD-07 Seat state machine and hold expiry

Seats move AVAILABLE → HELD → PAYING → SOLD, or back to AVAILABLE on release, expiry or compensation. A HELD seat whose `hold_expires < now()` is treated as AVAILABLE by the hold statement itself, so expiry is correct even if no background job runs. A sweeper in inventory-service resets expired holds every 5 s and publishes `hold_expired` events so that orders and seat maps become accurate. PAYING seats do not expire in inventory; the Saga owns the payment deadline (prevents a hold from expiring while money is being taken).

`now()` here is the CockroachDB transaction timestamp (hybrid logical clock), not a client clock.

**Serves.** FR-04, FR-06, LIV-1, SAF-3.

## AD-08 Range splits per section

CockroachDB splits ranges automatically only when they grow large (default target size is far above our data volume), so all seats would sit in one range. When an event is published, inventory-service runs `ALTER TABLE seats SPLIT AT VALUES (...)` for each section. Each section then has its own range, its own Raft group and its own leaseholder, so contention on one section does not serialize other sections. This is **range partitioning, not consistent hashing**; we will not claim otherwise.

**Serves.** MC-3, SCL-2, PERF-2.

## AD-09 Transaction helper and retry rules

`run_txn(fn)` runs `fn` in a SERIALIZABLE transaction and:
* SQLSTATE **40001** (serialization failure, "restart transaction") → retry the whole function, up to 5 times, exponential backoff with jitter;
* SQLSTATE **40003** (ambiguous result) → raise `OutcomeUnknown`; the caller reads the rows by their idempotency key to learn what happened;
* connection error or statement timeout (57014) → raise `DatabaseUnavailable` (transient).

**Rule: nothing irreversible inside `fn`.** No HTTP calls, no message publishing. If a payment call were inside a retried function, a retry after 40001 would charge the customer twice. External effects happen between transactions, guarded by idempotency keys (AD-06, AD-10).

**Serves.** LIV-2, SAF-1, SAF-2, FT-3.

## AD-10 Payment: authorise / void, circuit breaker

payment-service records `PENDING` (transaction 1), calls the provider outside any transaction with the payment key, then records the result and the Saga reply (transaction 2, with outbox). A timeout is **not** a decline: the service queries the provider's status by key. The provider client sits behind a circuit breaker (CLOSED → OPEN after 5 consecutive failures for 30 s → HALF_OPEN probe). Capture and refund are out of scope; "refund" in this system is a **void** of an authorisation.

**Serves.** FR-05, FT-5, SAF-2, MC-9.

## AD-11 Admission control

Before accepting a new hold, order-service checks the depth of `inventory.commands` (polled every second) and the number of unsent outbox rows. Above the high-water mark (default 500) new holds get HTTP 429 at once; confirm and release are always admitted so that buyers who already hold seats can finish. Accepted work is never discarded.

**Serves.** FR-11, PERF-5, MC-10.

## AD-12 Entry point and authentication

One NGINX container load-balances over the service replicas (round robin, passive health checks `max_fails=2 fail_timeout=10s`). order-service issues HS256 JWTs; every service verifies tokens itself with the shared secret, so no extra auth round trip. NGINX is a single point of failure in the lab (stated limitation; the extended profile can run two NGINX instances, but without a virtual IP the client still needs one address).

**Serves.** SEC-1, SEC-2, SCL-1, FT-4.

## AD-13 Cluster sizing

**Number of nodes ≠ replication factor.** Fault tolerance depends on the replication factor (RF) of each range: a range with RF = *n* needs a majority ⌊n/2⌋+1 of its replicas, so it survives ⌊(n−1)/2⌋ replica losses. Adding nodes while keeping RF = 3 spreads load and helps recovery (re-replication has somewhere to go) but each range still survives only **one** failure.

| | Presentation profile (default) | Extended profile |
|---|---|---|
| CockroachDB | 3 nodes, RF = 3, quorum 2, tolerates 1 node | 5 nodes, RF = 5, quorum 3, tolerates 2 nodes |
| RabbitMQ | 1 broker (stated SPOF) | 3 brokers, quorum queues with 3 members, tolerates 1 broker |
| Services | order ×2, inventory ×2, payment ×2 | same, scalable to ×3 |
| NGINX | 1 | 1 (2 optional) |
| Monitoring | Prometheus + Grafana, 1 each | same |
| Estimated memory | ≈ 7 GB (3 × 1.5 GB CockroachDB limit + rest) | ≈ 11 GB – close to the 14.9 GB host, run with nothing else open |

**Single-machine limitations.** All containers share one kernel, CPU and disk: a host crash takes down every "node" at once; network partitions are simulated by detaching containers from the Docker network; latencies are far lower than across real machines; the load generator competes with the system for CPU. Results show *mechanisms*, not production numbers.

**Network partition behaviour.** A partitioned node's ranges lose their leases to the majority side after the lease expires; the majority side continues; the minority side cannot commit (CP).

## AD-14 No cache

A seat map is ≤ 50 rows in one range; a cache would add staleness and invalidation for no measured need, and could never decide seat ownership. Revisit only if PERF-1 is missed (then an in-process 1 s TTL cache for seat maps only).

## AD-15 Raw SQL, no ORM

Every SQL statement in the report is the one that runs; transactions and retries are explicit. See `LANGUAGE_SELECTION.md`.

## AD-16 Observability

Each service exposes `/metrics` (prometheus-client) and writes JSON logs with `request_id`, `order_id`, `saga_id` and `message_id`. Prometheus scrapes services, CockroachDB (`/_status/vars`) and RabbitMQ (built-in Prometheus plugin). Grafana shows the dashboards. Distributed tracing (OpenTelemetry + Jaeger) is not in Phase 2: correlation IDs in logs give the same end-to-end view with fewer components; it can be added in the final phase if time allows.

**Serves.** MNT-4, bonus B2.

## AD-17 Lab security posture

CockroachDB runs in insecure mode and NGINX without TLS inside the lab network. SEC-3 and SEC-4 are therefore **not met** in Phase 2 and are reported as such.

**Licensing (verified 25 Nov 2026 against the official Licensing FAQ, applies to v24.3.0 and later; we run v26.4.1):** a multi-node cluster without a licence key is throttled **7 days after cluster initialisation** to 5 concurrent open SQL transactions; single-node clusters are never throttled. The free *Enterprise Free* licence (eligible for non-commercial academic research) requires telemetry to be sent, otherwise throttling starts after 7 days. Consequence for us: test and demo clusters are re-initialised from empty volumes (`down -v` → `up`), which resets the 7-day window; a long-lived cluster must use an Enterprise Free key stored only in `.env` (never committed).

## AD-18 Browsing when the database has lost quorum (To verify)

Phase 1 AVL-2 promised that browsing stays up with 2 of 3 nodes down. With strongly consistent reads this is impossible: a range without a majority cannot serve a current read. CockroachDB offers **stale reads** (`AS OF SYSTEM TIME` follower reads and bounded-staleness reads) that may be served by a local replica. Whether such a read works while its range has **no quorum** must be verified against the official documentation and by experiment in Step 4. If it works, browsing uses it and AVL-2 keeps its original target. If not, AVL-2 is reported as **not met** with the explanation – we will not quietly weaken the requirement.
