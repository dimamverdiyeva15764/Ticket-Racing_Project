# Source Code Walkthrough

All code is in `application/`. Python 3.12, FastAPI, psycopg 3 (CockroachDB), aio-pika (RabbitMQ). Every file starts with a docstring that says why it exists.

## How a request travels through the files

```
NGINX (gateway/nginx.conf)
 └► order_service/main.py ─ app + start-up (trcommon/runtime.py)
     └► order_service/orders_api.py::create_order
         ├► trcommon/auth.py::require("buyer")            JWT check
         ├► trcommon/db.py::run_txn                       ONE serializable transaction:
         │    ├► trcommon/idempotency.py                    Idempotency-Key lookup / remember
         │    └► order_service/saga.py::Orchestrator.start  order + saga + saga_log + outbox row
         ├► trcommon/outbox.py::OutboxRelay.wake ─► RabbitMQ (publisher confirm)
         │        └► inventory_service: trcommon/consumer.py ─► inventory_service/seats.py::reserve
         │                 (inbox + conditional UPDATE + reply in outbox, ack after commit)
         │        ◄─ reply ─ order_service/saga.py::handle_message (RESERVING → HELD)
         └► order_service/waiters.py::wait_for_order       returns HELD / 409 / 202
```

## Shared library – `libs/trcommon/`

| File | Responsibility | Key functions | Read this to explain… |
|---|---|---|---|
| `config.py` | all settings from environment variables | `settings()`, `Settings.dsn` | MNT-2; why the DSN lists all three nodes |
| `db.py` | connection pool, **`run_txn`** | 40001 → retry with backoff; 40003 → `OutcomeUnknown`; timeout → `DatabaseUnavailable`; broken connection → retry | serializable retries, ambiguous commits, failover |
| `outbox.py` | Transactional Outbox | `enqueue()` (inside the business transaction), `OutboxRelay.drain()` (claim → publish with confirm → mark) | why a crash after commit loses no message |
| `inbox.py` | Inbox | `first_delivery()` – `INSERT … ON CONFLICT DO NOTHING RETURNING` | why a redelivered message has no second effect |
| `consumer.py` | message consumer | `_on_message`: inbox + handler + outbox in one txn → ack; DB problem → requeue; bad message → DLQ | at-least-once delivery + effectively-once effect |
| `amqp.py`, `topology.py` | broker connection, exchanges and quorum queues | `publish()` waits for the confirm; `declare_topology()` | delivery limit 5, dead-letter queues |
| `idempotency.py` | client idempotency keys | `request_hash`, `lookup`, `remember`, `check_same_request` | 10 identical requests → 1 order |
| `auth.py`, `http.py` | JWT, roles, error format, request IDs, HTTP metrics | `require()`, `install()` | 401/403, the error JSON, correlation IDs |
| `runtime.py` | start-up order, supervised background loops, `/health` | `Runtime.start()` | what each container does when it starts |
| `metrics.py`, `log.py`, `crash.py` | Prometheus metrics, JSON logs, test crash points | `crash_point()` | the failure experiments |

## inventory-service – `services/inventory_service/`

* `catalog.py` – `publish_event` (one transaction for event + sections + seats; then `split_ranges`), `list_events`, `seat_map` (shows an expired hold as AVAILABLE).
* `seats.py` – **the seat engine**. `reserve`: (1) already held by this order? same answer; (2) candidates (the requested seat or 3 random free ones); (3) conditional `UPDATE … RETURNING`. `release`: only the holding order can release.
* `sweeper.py` – every 5 s frees expired holds and emits `HoldExpired`.

## order-service – `services/order_service/`

* `auth_api.py` – register (bcrypt cost 12 in a thread; the primary key makes concurrent registrations safe) and login (JWT, 30 min).
* `orders_api.py` – `POST /orders`, `GET /orders/{id}`, `DELETE /orders/{id}`; confirm returns 501 (backlog).
* `saga.py` – **the orchestrator**: `start`, `request_release`, `handle_message` (one transition per reply, ignores wrong-state replies, compensates a late `SeatReserved`), `recovery_loop` (resend / give up / expire using `next_action_at`).
* `waiters.py`, `main.py` – waiting for the Saga result inside an HTTP request; the `tr.notify` broadcast wakes the right replica.

## Infrastructure

`docker-compose.yml` (all containers, health checks, start order), `database/init/init.sh` + `database/migrations/*/001_init.sql` (cluster init and schema), `gateway/nginx.conf`, `monitoring/prometheus.yml`, `Dockerfile`, `tasks.ps1`.

## Tests and experiments

`tests/unit`, `tests/integration` (real CockroachDB + RabbitMQ in an isolated `tests_db`), `tests/e2e` (through NGINX). `tools/experiments/run.py` (load experiments), `faults.sh` (fault injection), `batch.sh` (fresh cluster per run), `summarize.py` (requirement verdicts), `tools/audit.py` (double-sale audit across both databases).
