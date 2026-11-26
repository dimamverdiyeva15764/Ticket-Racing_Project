# Bonus Extensions

The assignment (as quoted in `HW4 (2).md`) offers six extensions worth 5 % each, maximum 10 %. **Nothing is claimed until it is implemented, demonstrated and accepted by the instructor.**

## 1. Comparison

Scores 1 (poor) – 5 (excellent). "Own work" = how much of the extension our team would genuinely implement, as opposed to switching on a feature of CockroachDB, RabbitMQ or Docker.

| Criterion | Raft leader election | Consistent-hashing sharding | **Metrics + failure injection** | HA / scalability / security | Containers / Kubernetes | **Transactional management patterns** |
|---|---|---|---|---|---|---|
| Relevance to TicketRace | 2 | 2 | 5 | 4 | 3 | 5 |
| Course alignment | 5 | 4 | 4 | 4 | 2 | 5 |
| Matches instructor advice (Saga, failure scenarios) | 1 | 1 | 5 | 2 | 1 | 5 |
| Own work (not a built-in feature) | 1 – CockroachDB already does Raft | 2 – CockroachDB uses range partitioning; we would build a separate toy | 4 | 2 – mostly configuration | 1 – Docker Compose is needed anyway | 5 |
| Demonstration quality | 3 | 3 | 5 | 3 | 2 | 5 |
| Learning difficulty (5 = easy) | 2 | 3 | 4 | 3 | 4 | 3 |
| Risk (5 = low) | 2 | 3 | 4 | 3 | 5 | 3 |
| **Total (max 35)** | 16 | 18 | **31** | 21 | 18 | **31** |

## 2. Selection

### B1 – Microservices transactional management patterns
* Orchestrated Saga with persistent state, timers and recovery (`SAGA.md`)
* Compensating transactions (release seat, void payment)
* Transactional Outbox (relay with publisher confirms)
* Inbox (deduplication in the same transaction as the business change)
* Idempotency keys at the API boundary

**Evidence we will show:** a purchase whose payment is declined ends CANCELLED with the seat AVAILABLE; killing the orchestrator mid-Saga and watching the other replica finish it; killing a service after commit but before publish, and showing the outbox delivers the message after restart; sending the same message twice and showing one effect.

### B2 – Metrics and controlled failure injection
* Project-level Prometheus metrics in every service (Saga states, compensations, outbox backlog, inbox duplicates, transaction retries, holds, latency histograms)
* CockroachDB and RabbitMQ metrics scraped by Prometheus
* Grafana dashboards designed for the failure demos
* Scripted, repeatable fault injection (kill/stop node, detach from network, kill service, crash at a named point, payment failure modes, overload)
* Experiments run three times with results stored as CSV/JSON and charts

**Evidence we will show:** the dashboard during a node kill (requests continue, retries spike, recovery time), during a payment outage (breaker opens, compensations rise), during overload (429s rise, accepted work drains).

## 3. What we will *not* claim

| Not claimed as bonus | Why |
|---|---|
| Raft leader election | Done inside CockroachDB per range and inside RabbitMQ quorum queues; we only observe it |
| Sharding | CockroachDB range partitioning; our range splits (AD-08) are configuration |
| Containers | Docker Compose is how we run the project, not an extension |

## 4. Why the Phase 1 choice changed

Phase 1 proposed "containers" (B1) and "metrics and failure injection" (B2). Containers is replaced by transactional patterns because the instructor explicitly pointed us to the Saga pattern and because it is substantial code that our team writes and can explain.
