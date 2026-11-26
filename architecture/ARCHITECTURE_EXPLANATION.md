# TicketRace Architecture – Explanation

> **TARGET STATE.** Nothing in this document is implemented yet. When code lands, a separate *current-state* view will be added and the two compared (Phase D of the plan). Diagrams that contradict the code will be corrected, not the other way round.

## 1. Diagram index

| Diagram | File | Purpose |
|---|---|---|
| System Context (C4 L1) | [`final-target-architecture/context/system-context.mmd`](final-target-architecture/context/system-context.mmd) | TicketRace as one box, its users and external systems |
| Containers (C4 L2) | [`final-target-architecture/containers/containers.mmd`](final-target-architecture/containers/containers.mmd) | Services, databases, broker, monitoring and how they talk |
| Components (C4 L3) | [`components/`](final-target-architecture/components/) – one file per service | Modules inside each service |
| **Final distributed architecture** | [`final-target-architecture/final-architecture.mmd`](final-target-architecture/final-architecture.mmd) | The main presentation diagram: boundaries, protocols, replication, monitoring, failure injection, recovery paths |
| Business process | [`sequence-diagrams/BUSINESS_PROCESS.md`](sequence-diagrams/BUSINESS_PROCESS.md) | Purchase lifecycle from request to confirmed / cancelled |
| Sequences (12) | [`sequence-diagrams/SEQUENCES.md`](sequence-diagrams/SEQUENCES.md) | Success, concurrency, duplicates and every failure path |
| State machines (4) | [`state-machines/STATE_MACHINES.md`](state-machines/STATE_MACHINES.md) | Order, seat, payment, Saga |
| Database | [`database-architecture/DATABASE_ARCHITECTURE.md`](database-architecture/DATABASE_ARCHITECTURE.md) | Nodes, ranges, Raft groups, leaseholders, quorum, transaction path |
| Deployment | [`final-target-architecture/deployment/deployment.mmd`](final-target-architecture/deployment/deployment.mmd) | Containers, networks, ports, volumes, health checks |
| Evolution | [`final-target-architecture/ARCHITECTURE_EVOLUTION.md`](final-target-architecture/ARCHITECTURE_EVOLUTION.md) | Cassandra → CockroachDB → final |

All sources are Mermaid (`.mmd` or fenced blocks in `.md`); GitHub and VS Code render them. SVG/PNG exports and the Draw.io version of the final diagram are produced once the diagrams are approved (needs `@mermaid-js/mermaid-cli`; installation will be asked for first).

## 2. The architecture in one paragraph

Buyers and organizers call one HTTP entry point (NGINX). NGINX balances requests across two replicas each of three Python services. **inventory-service** owns events and seats and is the only component that can decide who owns a seat. **payment-service** owns payment records and is the only component that talks to the external payment provider. **order-service** owns users, orders and the **Saga orchestrator** that drives a purchase across the other two. Services never write each other's data: they exchange commands and replies through **RabbitMQ**, written first to an **outbox** table in the same transaction as the business change and deduplicated by an **inbox** table at the receiver. All data lives in a **three-node CockroachDB cluster** (one database per service), where every range is replicated three times by its own Raft group. Prometheus scrapes metrics from every component, Grafana shows them, and scripted fault injection kills, stops or disconnects containers to demonstrate recovery.

## 3. Communication summary

| From → To | Protocol | Sync / async | What is transferred |
|---|---|---|---|
| Client → NGINX | HTTP/1.1 + JSON, port 8080 | sync | REST requests with JWT and `Idempotency-Key` |
| NGINX → services | HTTP, port 8000 | sync | Proxied requests; round robin; passive health checks |
| Services → CockroachDB | PostgreSQL wire protocol, port 26257 | sync | Parameterised SQL in serializable transactions |
| Service outbox relay → RabbitMQ | AMQP 0-9-1, port 5672 | async | Persistent JSON messages; publisher confirms |
| RabbitMQ → service consumers | AMQP 0-9-1 | async | Deliveries; manual ack after commit |
| payment-service → provider | HTTP + JSON, port 9000 | sync (timeout 2 s) | authorise / status / void by key |
| CockroachDB ↔ CockroachDB | gRPC over TCP, port 26257 | – | Raft log replication, heartbeats, snapshots, distributed transaction traffic |
| Prometheus → all | HTTP GET `/metrics`, `/_status/vars`, RabbitMQ `:15692` | pull every 5 s | Metric samples |
| Grafana → Prometheus | HTTP (PromQL) | sync | Dashboard queries |
| Fault scripts → Docker | Docker CLI / Engine API | – | kill, stop, network disconnect, env-controlled crash points |

## 4. Component analysis

Each component answers the 14 questions from the brief: (1) problem solved, (2) why needed, (3) if removed, (4) responsibilities, (5) not its responsibilities, (6) talks to, (7) data in/out, (8) protocol, (9) stateful?, (10) where state lives, (11) horizontal scaling, (12) on failure, (13) recovery, (14) single point of failure?

### 4.1 NGINX (entry point / load balancer)
1. One stable address for clients while service instances come and go. 2. We run several replicas per service. 3. Clients would need to know every instance and handle failover themselves. 4. Routing by path prefix (`/auth`, `/orders`, `/kv`, `/admin` → order; `/events` → inventory), round robin, passive health checks, request-size and rate limits (SEC-5, later). 5. No authentication, no business logic. 6. Clients, all three services. 7. HTTP requests/responses unchanged. 8. HTTP. 9. No. 10. – 11. Yes in principle, but clients need one address (no virtual IP in the lab). 12. All external requests fail; internal Sagas continue. 13. Docker restart policy, < 30 s. 14. **Yes – stated lab limitation.**

### 4.2 order-service (×2)
1. Accepts buyer requests and coordinates purchases across services. 2. A purchase spans three data owners and an external system. 3. No one would know whether a purchase is complete; failures would leave money or seats stuck. 4. Registration, login, JWT; order API with idempotency keys; admission control; Saga orchestrator with recovery loop; KV service; outbox relay and inbox consumer for replies/events. 5. Does **not** decide seat ownership; does **not** call the payment provider; never touches `inventory_db` or `payments_db`. 6. NGINX, CockroachDB (`orders_db`), RabbitMQ. 7. In: HTTP requests, reply/event messages. Out: HTTP responses, commands. 8. HTTP, SQL, AMQP. 9. **Stateless process**; all state in the database. 10. `orders_db`: users, idempotency_keys, orders, sagas, saga_log, outbox, inbox, kv_namespaces, kv_entries, dlq_replays. 11. Yes – any replica can serve any request and recover any Saga. 12. Its HTTP requests fail over to the other replica; its unacked messages are redelivered; its in-flight Sagas are picked up by the other replica's recovery loop. 13. Restart; recovery loop resumes from `sagas.next_action_at`. 14. No (two replicas).

### 4.3 inventory-service (×2)
1. Decides, atomically and exactly once, who owns each seat. 2. The core invariant (no double sale) must have one authority. 3. Overselling. 4. Publish events (seats + range splits); browse; ReserveSeat, LockSeatForPayment, ConfirmSeat, ReleaseSeat commands; hold-expiry sweeper; `hold_expired` events. 5. No payments, no orders, no users. 6. NGINX (browse, publish), RabbitMQ, CockroachDB (`inventory_db`). 7. In: HTTP, commands. Out: seat maps, replies, events. 8. HTTP, AMQP, SQL. 9. Stateless process. 10. `inventory_db`: events, sections, seats, outbox, inbox. 11. Yes – correctness comes from the database, not from locks in memory. 12. Commands wait in the queue or go to the other replica; browse fails over. 13. Restart; redelivery. 14. No.

### 4.4 payment-service (×2)
1. Isolates the unreliable external provider. 2. The provider can be slow, fail or answer late; this must not leak into other services. 3. Every service would need its own timeouts and reconciliation; double charges become likely. 4. AuthorisePayment and VoidPayment commands; status reconciliation by key; circuit breaker; payment records. 5. Does not decide whether a purchase continues – it reports outcomes to the orchestrator. 6. RabbitMQ, CockroachDB (`payments_db`), provider. 7. In: commands. Out: replies; HTTP calls to provider. 8. AMQP, SQL, HTTP. 9. Stateless process; breaker state is in memory per replica (each replica opens independently – documented). 10. `payments_db`: payments, outbox, inbox. 11. Yes. 12. Commands wait; Sagas time out and retry. 13. Restart; redelivery; payment key makes retries safe. 14. No.

### 4.5 payment-provider-mock (external system stand-in)
Outside the TicketRace boundary. Represents a real provider. Modes: delay, failure rate, decline rate, late success. Idempotent by key; void is final. State is in memory – it must not be restarted during an experiment (stated limitation).

### 4.6 RabbitMQ
1. Decouples services in time: a sender does not need the receiver to be up. 2. Saga commands must survive receiver crashes and be retried. 3. Synchronous HTTP between services: a slow payment would block the order API; a down inventory would lose commands. 4. Durable quorum queues, routing, retry queues with TTL, dead-letter queues. 5. Not the source of truth – the outbox is; not responsible for deduplication – the inbox is. 6. All services; Prometheus. 7. Persistent JSON messages. 8. AMQP 0-9-1. 9. Yes. 10. Its data volume. 11. As a 3-node cluster (extended profile). 12. Relays cannot publish; outbox rows accumulate; nothing committed is lost; new holds may be shed. 13. Restart; relays drain the backlog. 14. **Yes in the presentation profile (1 broker)**; no in the extended profile.

### 4.7 CockroachDB cluster (3 nodes)
1. Durable, replicated, strongly consistent storage. 2. All invariants depend on it. 3. No system. 4. Serializable transactions, replication (RF = 3, Raft per range), automatic lease transfer, range splitting. 5. No business rules beyond constraints (PK, CHECK, FK). 6. All services; Prometheus. 7. SQL. 8. PostgreSQL wire protocol; node-to-node gRPC. 9. Yes. 10. One volume per node. 11. Add nodes; ranges rebalance. 12. One node down: ranges re-elect leaders on the survivors. Two down: ranges lose quorum, requests fail fast (CP). 13. Restarted node catches up from Raft logs/snapshots. 14. No for one node; the whole cluster on one host is a lab limitation.

### 4.8 Prometheus, Grafana (bonus B2)
Prometheus pulls metrics every 5 s from services, CockroachDB and RabbitMQ and stores them as time series on a volume; Grafana queries it for dashboards. Not on the request path: if they fail, TicketRace keeps working, only visibility is lost. Single instances (acceptable for monitoring in a lab).

### 4.9 Fault injection scripts (bonus B2)
Shell/Python scripts run on the host: `docker kill`, `docker stop`, `docker network disconnect`, provider mode changes, and `CRASH_AT=<point>` environment variables that make a service exit at a named point in test builds only. Not deployed as a container.

### 4.10 Considered and rejected

| Candidate | Why not |
|---|---|
| Separate auth service | No separate data invariant; adds a hop to every request; JWTs are verified locally |
| Separate event-catalog service | Events and seats change together (publishing creates seats); splitting them needs a Saga just to publish an event |
| API gateway product (Kong, Traefik) | NGINX covers routing, balancing and rate limits |
| Database load balancer (HAProxy) | The psycopg connection string lists all three nodes and fails over itself |
| Redis cache | AD-14 |
| Distributed tracing | AD-16 – correlation IDs in logs first |
| Kubernetes | Heavier than the 14.9 GB host comfortably allows; Compose is enough to show the mechanisms |

## 5. Transaction boundaries

* **Inside one service:** one `run_txn` = one ACID, serializable transaction. It always contains the business change + the inbox insert (if triggered by a message) + the outbox insert (if it sends something).
* **Across services:** never one transaction. The Saga connects local transactions with messages; consistency across services is eventual, with invariants protected by semantic locks (HELD/PAYING) and compensations.
* **External provider:** never inside a transaction.

## 6. Consistency, CAP and PACELC (summary – full analysis in `docs/design/CONSISTENCY_ANALYSIS.md`, to be written)

* Within a service: **serializable** transactions; reads see all writes committed before them.
* Across services: **eventual**, by design of the Saga, with every intermediate state defined.
* **CAP:** under a partition, CockroachDB ranges without a majority stop serving (consistency chosen over availability → **CP**).
* **PACELC:** **PC/EC** – under partition it chooses consistency; else it still pays consensus latency for consistency on every write.
