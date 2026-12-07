# Configuration Contract

All settings come from environment variables. Docker Compose reads them from `application/.env`, which is **never committed**; `application/.env.example` documents them and `tasks.ps1 init` creates `.env` with random secrets.

| Variable | Default | Used by | Meaning |
|---|---|---|---|
| `JWT_SECRET` | *(random, generated)* | order, inventory | HS256 signing key shared by all services that verify tokens |
| `JWT_TTL_SECONDS` | 1800 | order | Token lifetime (SEC-1) |
| `BCRYPT_COST` | 12 | order | Password hash cost (SEC-1) |
| `RABBITMQ_USER` | `ticketrace` | broker, all services | Broker user |
| `RABBITMQ_PASS` | *(random, generated)* | broker, all services | Broker password |
| `DB_HOSTS` | `crdb1,crdb2,crdb3` | all services | CockroachDB nodes; the driver picks one at random and fails over |
| `DB_STATEMENT_TIMEOUT_MS` | 2000 | all services | Statement timeout – an unavailable range fails fast (FT-3) |
| `DB_CONNECT_TIMEOUT_S` | 2 | all services | Connection timeout per node (FT-2) |
| `DB_POOL_MIN` / `DB_POOL_MAX` | 2 / 40 | all services | Connection pool size |
| `TXN_MAX_RETRIES` | 5 | all services | Retries after SQLSTATE 40001 |
| `HOLD_SECONDS` | 120 | order | Hold duration (FR-04) |
| `ORDER_WAIT_SECONDS` | 5 | order | How long `POST /orders` waits for the hold result (LIV-2) |
| `SAGA_STEP_TIMEOUT_S` | 5 | order | Resend a command if no reply within this time |
| `SAGA_MAX_ATTEMPTS` | 5 | order | Resends before compensation / NEEDS_ATTENTION |
| `SAGA_RECOVERY_INTERVAL_S` | 1 | order | Recovery loop period |
| `SWEEP_INTERVAL_S` | 5 | inventory | Expired-hold sweeper period (LIV-1) |
| `PAYMENT_PROVIDER_URL` | `http://payment-provider-mock:9000` | payment | Base URL of the (simulated) payment provider (FR-05) |
| `PAYMENT_PROVIDER_TIMEOUT_S` | 3 | payment | Timeout per provider call; below SAGA_STEP_TIMEOUT_S so a resend never overlaps a live call for long |
| `PAYMENT_CIRCUIT_THRESHOLD` / `PAYMENT_CIRCUIT_COOLDOWN_S` | 5 / 10 | payment | Circuit breaker: open after N consecutive provider failures, retry after the cooldown |
| `PAYMENT_MAX_CONCURRENCY` | 32 | payment | Most provider calls in flight per replica (commands are acked after T1, so this bounds the work) |
| `OUTBOX_POLL_MS` | 500 | all services | Outbox relay safety-net poll |
| `CONSUMER_PREFETCH` | 10 | all services | AMQP prefetch |
| `CRASH_AT` | *(empty)* | all services | Test-only crash point, e.g. `after_commit_before_publish`, `after_commit_before_ack` |
| `LOG_LEVEL` | `INFO` | all services | Log level |

Changing timeouts, retry limits or the hold time requires no code change (MNT-2).
