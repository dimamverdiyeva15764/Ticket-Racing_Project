# Architecture Guide

Diagrams: `architecture/current-architecture/` (what runs today) and `architecture/final-target-architecture/` (the complete plan). Decisions and their reasons: `docs/design/ARCHITECTURAL_DECISIONS.md`.

## The simple picture

```
Buyer ──HTTP──► NGINX ──► order-service (x2) ──messages──► RabbitMQ ──► inventory-service (x2)
                               │                                              │
                               └──────────── SQL ──► CockroachDB (3 nodes) ◄──┘
```

## Every component

| Component | Why it exists | Talks to | State | When it fails |
|---|---|---|---|---|
| **NGINX** | one address for clients; spreads requests over replicas | clients, services (HTTP) | none | all external requests fail until Docker restarts it (measured: back in 6.8 s). Single point of failure – stated lab limitation |
| **order-service ×2** | login, orders, the Saga orchestrator | NGINX, CockroachDB (`orders_db`), RabbitMQ | none in memory – all in the database | the other replica takes the traffic and the unacknowledged messages; its Sagas are continued by the other replica's recovery loop (FT-4: 99.8 % success while killing replicas) |
| **inventory-service ×2** | the ONLY authority on seats | NGINX, CockroachDB (`inventory_db`), RabbitMQ | none in memory | same as above |
| **payment-service ×2** | (backlog) will talk to the payment provider | RabbitMQ, CockroachDB (`payments_db`) | none | today it only answers "not implemented" |
| **RabbitMQ** | delivers commands even if the receiver is down right now | all services (AMQP) | queued messages | services keep committing; messages wait in the outbox and are sent when it is back (measured restart 6.6 s). Single broker = stated limitation |
| **CockroachDB ×3** | durable, replicated, strongly consistent data | all services (SQL) | everything | 1 node down: other two elect new leaders, work continues (AVL-1: 100 % success in 3 runs). 2 down: no majority → requests fail fast with 503, nothing written partially |
| **Prometheus** | collects metrics for the failure experiments | all (HTTP pull) | time series | only visibility is lost |

## How the pieces keep their promises

* **No double sale** – a seat changes only through ONE conditional `UPDATE` inside a serializable transaction. CockroachDB orders conflicting transactions; the loser sees 0 rows. Verified: 200 parallel transactions on one seat → 1 winner; 5 flash sales → 0 double sales.
* **No lost message** – the message is written to the outbox table in the same transaction as the change (Transactional Outbox). Verified by crashing a replica after commit but before publish: 0 lost.
* **No double effect** – every consumer records the message ID in an inbox table in the same transaction (Inbox). Verified by crashing after commit but before acknowledgement: the redelivery was skipped.
* **No forgotten purchase** – the Saga's state and timers are rows in `sagas`; any replica can continue any Saga.

## Database: ranges, Raft, leaseholders

CockroachDB cuts tables into **ranges**. Each range has 3 replicas on 3 nodes, forming its **own Raft group** with its own leader; one replica is the **leaseholder** that serves reads and coordinates writes. We split the `seats` table so that **each (event, section) is its own range** – buyers of section A never slow down buyers of section B. See `architecture/database-architecture/DATABASE_ARCHITECTURE.md`.

## CAP / PACELC in one line each

* **CAP:** under a partition a range without a majority stops instead of answering wrongly → **CP**.
* **PACELC:** **PC/EC** – consistency is chosen both during partitions and (paying consensus latency) in normal operation.

## Known limits (honest)

Everything runs on one laptop, so "node failures" are container failures and network partitions are simulated with Docker networking. Under a burst of 1,000 buyers the slowest answers took up to 26 s (LIV-2 not met): each hold commits about a dozen replicated rows, and all three "nodes" share one CPU.
