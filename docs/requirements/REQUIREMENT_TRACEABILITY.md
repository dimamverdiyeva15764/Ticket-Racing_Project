# Requirement Traceability Matrix

Course concept → assignment criterion → requirement → architectural component → implementation → test → demonstration.

* **Course concepts** are inferred from the Phase 1 report (Table C-1 and references) because the syllabus and lecture slides are not yet available. **(assumption – verify against the syllabus)**
* **Implementation and test paths are planned**, not yet created. They are updated as code lands; anything without a passing test stays *Not started* / *In progress* in `FEATURE_STATUS.md`.

| Course concept | Criterion (syllabus, via Phase 1) | Requirements | Component | Implementation (planned) | Test (planned) | Demonstration |
|---|---|---|---|---|---|---|
| Replication, key-value stores | MC-1 Replicated distributed KV service | FR-08, SAF-6, SEC-1, SEC-2 | order-service KV module; CockroachDB RF = 3 | `services/order/app/kv/` | `test_kv.py` | PUT, kill a node, GET returns the value |
| Message-oriented middleware, asynchronous communication | MC-2 Message processing | FR-09, SAF-5, LIV-5, PERF-2, PERF-3, FT-4, FT-6, SCL-1 | messaging library (outbox, relay, inbox, consumer); RabbitMQ | `libs/trcommon/outbox.py`, `inbox.py`, `consumer.py` | `test_outbox_relay.py`, `test_inbox_duplicate.py` | RabbitMQ UI: queues and message flow during a purchase |
| Partitioning / sharding | MC-3 Partitioning | FR-02, LIV-3, PERF-1, SCL-2 | inventory Catalog; CockroachDB ranges | `services/inventory/app/catalog/splits.py` | `test_publish_event.py` (range check) | `SHOW RANGES FROM TABLE seats` – one range per section, leaseholders spread |
| Replication, consensus (Raft), quorum | MC-4 Replication | AVL-1, FT-1, SAF-1 | CockroachDB cluster (3 nodes, RF = 3) | `docker-compose.yml`, `infra/cockroach/` | experiment S2 | `cockroach node status`; kill a node during load |
| Failure models, failure detection, recovery | MC-5 Failure recovery | FR-06, LIV-1, LIV-2, FT-1, FT-2, FT-4, FT-6, FT-7 | Saga recovery loop, sweeper, NGINX, Raft | `services/order/app/saga/recovery.py`, `services/inventory/app/seats/sweeper.py` | `test_orchestrator_crash_recovery.py`, S2, S3 | Kill orchestrator mid-purchase; other replica finishes |
| Consistency models, CAP, PACELC, serializability | MC-6 Documented consistency model | SAF-1 … SAF-4, SAF-6, AVL-1, AVL-2, PERF-1 | inventory seat transactions; `run_txn` | `libs/trcommon/db.py`, `services/inventory/app/seats/` | `test_concurrent_hold_one_winner.py`, S1 | 200 concurrent holds → 1 winner; audit clean |
| Idempotence, exactly-once vs at-least-once | MC-7 Idempotent APIs | SAF-2, SAF-3, SAF-5, LIV-2, LIV-5, FT-6 | idempotency keys; inbox; payment key | `libs/trcommon/idempotency.py` | `test_idempotent_create_order.py` | Send the same request twice; show one order |
| Reliable messaging, poison messages | MC-8 Dead-letter queues | FR-10, FT-7 | retry queues, DLQ, replay tool | `libs/trcommon/consumer.py`, `tools/dlq_replay.py` | `test_poison_to_dlq.py` | Poison message lands in DLQ; replay |
| Fault isolation, cascading failures | MC-9 Circuit breakers | FR-05, PERF-3, FT-5 | payment-service breaker | `services/payment/app/breaker.py` | `test_breaker_transitions.py`, S4 | Provider down → breaker OPEN in Grafana |
| Overload, back-pressure | MC-10 Load shedding | FR-11, PERF-5, AVL-2 | order-service Admission Control | `services/order/app/admission.py` | `test_admission_429.py`, S5 | Overload profile → 429s, confirms still succeed |
| Distributed transactions, 2PC vs Saga | Instructor advice (reported) + bonus B1 | FR-04, FR-05, FR-06, SAF-2, LIV-5 | Saga orchestrator; participants | `services/order/app/saga/` | `test_saga_*.py` | Declined payment → compensation → seat AVAILABLE |
| Monitoring, fault injection | Bonus B2 | MNT-4, FR-12 | Prometheus, Grafana, `tools/faults/` | `infra/prometheus/`, `infra/grafana/` | experiments S1–S5 | Live dashboards during faults |
| Logical / physical time | (Phase 1 ref. [6]) | LIV-1, AD-07 | CockroachDB hybrid logical clock; hold expiry by DB timestamp | `services/inventory/app/seats/hold.py` | `test_expiry.py` | Explain why client clocks are not trusted |

## Requirement → component (reverse index)

| Component | Requirements it must satisfy |
|---|---|
| NGINX | SCL-1, FT-4, AVL-3, SEC-4, SEC-5 |
| order-service – Auth | FR-01, SAF-4, SEC-1, SEC-2 |
| order-service – Order API + idempotency | FR-04, FR-05, FR-06, FR-07, SAF-5, LIV-2, PERF-2 |
| order-service – Saga orchestrator | FR-05, FR-06, SAF-2, LIV-5, FT-6 |
| order-service – Admission Control | FR-11, PERF-5, AVL-2 |
| order-service – KV | FR-08, SAF-6 |
| inventory-service | FR-02, FR-03, FR-04, FR-06, SAF-1, SAF-3, LIV-1, LIV-3, PERF-1, SCL-2, SCL-4 |
| payment-service | FR-05, FT-5, PERF-3, SAF-2 |
| Messaging library + RabbitMQ | FR-09, FR-10, FT-4, FT-6, FT-7, SAF-5 |
| CockroachDB cluster | SAF-1, AVL-1, AVL-2, FT-1, FT-2, LIV-4, SCL-3, SEC-3 |
| Compose / deployment | MNT-1, MNT-2, MNT-3, SCL-1 |
| Prometheus / Grafana / faults | MNT-4, FR-12 |
| Tests and tools | MNT-5, FR-12 |
