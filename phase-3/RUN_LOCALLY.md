# Running TicketRace on your local machine — step by step

The whole application has two parts:

| Part | Folder | Runs as |
|---|---|---|
| Backend: gateway, 4 services, CockroachDB, RabbitMQ, Prometheus | `C:\Users\Habib\Desktop\Hub\TicketRace\application` | Docker containers |
| Frontend: React website | `C:\Users\Habib\Desktop\Hub\TicketRace_Web` | Vite dev server (Node.js) |

Run every command below in **PowerShell**.

---

## Step 1 — Install the tools (once)

1. **Docker Desktop**: https://www.docker.com/products/docker-desktop/
   - After installing, open Docker Desktop and wait until it says **"Engine running"**.
   - In *Settings → Resources*, give Docker at least **6 GB of memory**.
2. **Node.js 22 LTS** (or newer; anything from 20.19 works): https://nodejs.org/

Check that both are installed:

```powershell
docker --version
```

```powershell
docker compose version
```

```powershell
node -v
```

Each command should print a version number. On this machine they printed Docker 29.9, Compose v5.6 and Node v25.8.

---

## Step 2 — Make sure the ports are free

The application uses these ports on your computer:

| Port | Used by |
|---|---|
| 8080 | API gateway |
| 5173 | Website (dev server) |
| 8081 | CockroachDB console |
| 15672 | RabbitMQ console |
| 9090 | Prometheus |
| 26257 | CockroachDB SQL |

If another program already uses one of them, close that program first.

---

## Step 3 — Start the backend

```powershell
cd C:\Users\Habib\Desktop\Hub\TicketRace\application
```

```powershell
.\tasks.ps1 up
```

What this does:

1. **First run only:** creates `application\.env` with random secrets: the JWT key and the RabbitMQ password. This file is private; never commit or share it.
2. Builds the Docker images. The first build takes a few minutes.
3. Starts all containers and **waits until every one is healthy**, which takes about 1–2 minutes.
4. Creates the databases and tables automatically, through the `db-init` container.

> If PowerShell says *"running scripts is disabled on this system"*, run this once and try again:
> ```powershell
> Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
> ```
> Or start the stack without the script:
> ```powershell
> docker compose up -d --build --wait
> ```
> In that case, first copy `.env.example` to `.env` and fill in `JWT_SECRET` and `RABBITMQ_PASS` with long random values.

**Check it worked:**

```powershell
.\tasks.ps1 status
```

All containers should show `running (healthy)`.

```powershell
Invoke-RestMethod http://localhost:8080/events
```

This returns an empty list on a new cluster, or events if it already has data. An error means the gateway is not ready yet. Wait 30 seconds and try again.

---

## Step 4 — Add demo data

Open a second PowerShell window, or reuse the same one:

```powershell
cd C:\Users\Habib\Desktop\Hub\TicketRace_Web
```

```powershell
node scripts\seed.mjs
```

This calls the real API, exactly like a user would, to create:

- the account **`demo_organizer`** (organizer role);
- the account **`demo_buyer`** (buyer role);
- **6 events** with sections and prices.

The password for both accounts is the `DEMO_PASSWORD` environment variable. In this packaged copy `scripts\seed.mjs` has no built-in default, so set it first. To choose your own password:

```powershell
$env:DEMO_PASSWORD = 'choose-a-password'; node scripts\seed.mjs
```

Run the seed script **once** per fresh cluster. Each extra run adds 6 more events.

---

## Step 5 — Start the website

In `C:\Users\Habib\Desktop\Hub\TicketRace_Web`:

```powershell
npm install
```

You only need `npm install` the first time, or after `package.json` changes.

```powershell
npm run dev
```

Leave this window open: it is the running website. The site talks to the backend through `/api`, which Vite forwards to `http://localhost:8080`.

---

## Step 6 — Open the application

Open **http://127.0.0.1:5173** in your browser.

Try the full journey:

1. **Sign in** as `demo_buyer`, or register a new buyer account.
2. Open an event, choose a section and a quantity, and pick seats on the seat map.
3. Click **Reserve seats**. The seats are held for **2 minutes** and a countdown is shown.
4. On checkout, pick a **test payment method**:
   - **Visa** or **Mastercard** (`pm_card_visa`, `pm_card_mastercard`): payment approved, and you see *"You're going!"*;
   - **Declined card** (`pm_card_declined`): payment declined, and the seats are released.
5. Open **Account** to see *My bookings*, the booking details and your *Payment history*.
6. **Sign out**, sign in as `demo_organizer` and open **Organizer**. There you can see sales and revenue, and publish a new event.

Payments are simulated. No real money is involved and no card numbers are ever entered.

Other consoles, if you want to look inside:

| URL | What |
|---|---|
| http://localhost:8081 | CockroachDB console (nodes, databases) |
| http://localhost:15672 | RabbitMQ console. The username and password are `RABBITMQ_USER` and `RABBITMQ_PASS` in `application\.env` |
| http://localhost:9090 | Prometheus metrics |

---

## Step 7 (optional) — Run the automated tests

```powershell
cd C:\Users\Habib\Desktop\Hub\TicketRace\application
```

```powershell
.\tasks.ps1 test
```

The tests take about 1 minute and should end with `62 passed`.

The tests create their own users and events. Do Step 9 (reset) before a demo if you want clean data.

---

## Step 8 — Stop everything

1. Stop the website: press **Ctrl + C** in the `npm run dev` window.
2. Stop the backend. Your data is **kept**:

```powershell
cd C:\Users\Habib\Desktop\Hub\TicketRace\application
```

```powershell
.\tasks.ps1 down
```

Next time, run `.\tasks.ps1 up` and `npm run dev` again. You do not need to seed again.

---

## Step 9 — Reset to a clean state (before a demo)

> **Warning:** this permanently deletes all users, events, orders and payments in the local cluster.

```powershell
cd C:\Users\Habib\Desktop\Hub\TicketRace\application
```

```powershell
.\tasks.ps1 reset
```

```powershell
.\tasks.ps1 up
```

Then repeat **Step 4** (seed) and **Step 5** (website).

**Why reset before a demo?** The local CockroachDB cluster has no licence key. After **7 days**, CockroachDB starts throttling it and the app becomes slow or fails. A reset creates a new cluster and restarts the 7-day window.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| `error during connect` / `docker daemon is not running` | Open Docker Desktop and wait for "Engine running" |
| `port is already allocated` | Another program uses that port (Step 2). Close it, or stop an old TicketRace run with `.\tasks.ps1 down` |
| Website shows "Could not reach TicketRace", or the API returns 502 | The backend is still starting or was stopped. Run `.\tasks.ps1 status`, then wait or run `.\tasks.ps1 up` |
| `Port 5173 is in use` | An old `npm run dev` is still running. Close that window, or use the URL Vite prints instead |
| Login fails right after a reset | The reset deleted the accounts. Run `node scripts\seed.mjs` again |
| You are signed in but get errors after a reset | Sign out and sign in again |
| Everything is very slow, or the database times out | The cluster is older than 7 days. Do Step 9 |
| A container is unhealthy | View its logs, e.g. `.\tasks.ps1 logs payment-service` (Ctrl + C to leave) |

---

## Quick reference (after the first setup)

```powershell
cd C:\Users\Habib\Desktop\Hub\TicketRace\application; .\tasks.ps1 up
```

```powershell
cd C:\Users\Habib\Desktop\Hub\TicketRace_Web; npm run dev
```

Then open http://127.0.0.1:5173.
