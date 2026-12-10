# TicketRace — full-stack run guide (Phase 2)

TicketRace is a seat-booking system. It has these parts:

- **Backend** (`Hub\TicketRace\application`, branch `feature/fr05-payment`):
  - Python/FastAPI services: order, inventory, payment and a simulated payment provider. Each runs 2 replicas.
  - An NGINX gateway.
  - A 3-node CockroachDB cluster, RabbitMQ and Prometheus.
- **Frontend** (`Hub\TicketRace_Web`): React 19 + Vite + TypeScript. It talks only to the real gateway.

| Document | Contents |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | Components, purchase saga, correctness guarantees, changed files |
| [TEST_RESULTS.md](TEST_RESULTS.md) | Automated test run (62/62), browser end-to-end journey, failure scenarios |
| [STATUS.md](STATUS.md) | What is done, which agents did what, remaining issues |
| `TicketRace_Web/API_CONTRACT.md` | The REST API as the frontend uses it |
| `TicketRace/application/contracts/openapi.yaml` | Formal OpenAPI 3 contract |
| `TicketRace/application/contracts/CONFIG.md` | Every environment variable |
| `TicketRace/application/contracts/MESSAGES.md` | Saga commands and replies on RabbitMQ |

## 1. Prerequisites

- Docker Desktop with Compose v2. Give it about 6 GB RAM, because the stack runs 13 long-lived containers.
- Node.js 20 or newer. 22 is tested.
- Free ports: 8080 (gateway), 5173 (frontend dev server), 4173 (frontend preview), 8081 (CockroachDB UI), 15672 (RabbitMQ UI), 9090 (Prometheus).

## 2. Start the backend

```powershell
cd C:\Users\Habib\Desktop\Hub\TicketRace\application
.\tasks.ps1 up
```

`up` does three things:

1. Creates `.env` with random secrets on first run. The file is git-ignored and never committed.
2. Builds the images.
3. Starts everything and waits until every container is healthy, which takes about 1–2 minutes.

Database migrations are applied automatically by the `db-init` container. Each one runs only once.

On Git Bash, Linux or macOS, use the same Compose commands: `docker compose up -d --build --wait`.

> **CockroachDB licence throttle.** A fresh cluster runs without a licence key. After 7 days, CockroachDB starts throttling it. Before a demo, reset the cluster:
> `.\tasks.ps1 reset; .\tasks.ps1 up`
> **This deletes all data volumes** (users, events, orders). Re-seed afterwards (step 3).

Other tasks: `.\tasks.ps1 status`, `.\tasks.ps1 logs order-service`, `.\tasks.ps1 sql orders_db`, `.\tasks.ps1 down` (keeps the data).

## 3. Seed demo data (real API calls)

```powershell
cd C:\Users\Habib\Desktop\Hub\TicketRace_Web
node scripts\seed.mjs
```

The script goes through the gateway like any other client. It:

- registers `demo_organizer` and `demo_buyer`;
- publishes 6 events across several categories, with sections and prices.

You can run it again safely: existing accounts are reused, but each run publishes 6 more events.

The demo password comes from the `DEMO_PASSWORD` environment variable. In this packaged copy the script has no built-in default: set `DEMO_PASSWORD` first. These are test accounts for a local stack only.

## 4. Start the frontend

```powershell
cd C:\Users\Habib\Desktop\Hub\TicketRace_Web
npm install
npm run dev
```

The dev server runs at http://127.0.0.1:5173.

The frontend calls `/api/...`, and Vite proxies those calls to the gateway at `http://localhost:8080`. To use another gateway, set the `TICKETRACE_GATEWAY` environment variable.

For a production build: `npm run build`, then `npm run preview`, which serves http://127.0.0.1:4173 with the same proxy.

## 5. Use it

| URL | What |
|---|---|
| http://127.0.0.1:5173 | The web app |
| http://localhost:8080 | API gateway (`/auth`, `/events`, `/orders`, `/payments`) |
| http://localhost:8081 | CockroachDB console |
| http://localhost:15672 | RabbitMQ console (user and password are in `.env`) |
| http://localhost:9090 | Prometheus |

A typical demo:

1. Sign in as `demo_buyer` and open an event.
2. Pick seats on the live seat map and hold them. The hold lasts 120 s and a countdown shows it.
3. Pay with a **test payment method**:
   - `pm_card_visa` and `pm_card_mastercard` are approved;
   - `pm_card_declined` is declined, and the seats are released.
4. Check *My bookings* and *Payment history*.
5. Sign in as `demo_organizer` to see the organizer console, which shows sales and revenue per event.

No card numbers are ever accepted. Payments are simulated by `payment-provider-mock`, which stands in for an external provider. No real provider is connected.

## 6. Run the tests

```powershell
cd C:\Users\Habib\Desktop\Hub\TicketRace\application
.\tasks.ps1 test
```

This runs the unit, integration and end-to-end tests in a container on the compose network, against the running stack. It takes about 1 minute.

- To run only some tests: `.\tasks.ps1 test tests/e2e/test_e2e_payment.py`.
- The tests create their own users and events, so run `reset` and re-seed before a demo.

## 7. Environment variables

The backend reads these from `application/.env`. That file is created by `tasks.ps1 init` from `.env.example`.

**Required:**

- `JWT_SECRET`
- `RABBITMQ_USER`
- `RABBITMQ_PASS`

**Optional, with sensible defaults:**

- hold time: `HOLD_SECONDS=120`;
- saga timeouts and retries: `SAGA_STEP_TIMEOUT_S`, `SAGA_MAX_ATTEMPTS`;
- payment settings:
  - `PAYMENT_PROVIDER_URL`
  - `PAYMENT_PROVIDER_TIMEOUT_S`
  - `PAYMENT_CIRCUIT_THRESHOLD`
  - `PAYMENT_CIRCUIT_COOLDOWN_S`
  - `PAYMENT_MAX_CONCURRENCY`

The full table is in `contracts/CONFIG.md`.

**Frontend and seed script:**

- `TICKETRACE_GATEWAY` (default `http://localhost:8080`);
- `DEMO_PASSWORD` (seed script only).

## 8. API at a glance

All calls go through the gateway. Write requests need `Authorization: Bearer <jwt>`. `POST`/`DELETE` on orders also need an `Idempotency-Key: <uuid>` header.

| Method | Path | Role | Purpose |
|---|---|---|---|
| POST | `/auth/register`, `/auth/login` | – | Create an account / get a JWT |
| GET | `/events`, `/events/{id}` | – | Events with live available/held/sold counts per section |
| GET | `/events/{id}/seats?section=` | – | Seat map |
| POST | `/events` | organizer | Publish an event (sections, prices, category, description, image) |
| POST | `/orders` | buyer | Hold a seat (`seat_no` or `best_available`) |
| GET | `/orders`, `/orders/{id}` | buyer | Own orders |
| DELETE | `/orders/{id}` | buyer | Release a held seat |
| POST | `/orders/{id}/confirm` | buyer | Pay: `{"payment_method":"pm_card_visa"}` → 200 final state, or 202 `PAYING` |
| GET | `/payments` | buyer | Own payment history |
