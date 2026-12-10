# TicketRace Web

The web frontend for **TicketRace**, a ticket-booking platform. Buyers browse events, pick seats on a
live seat map, hold them for 2 minutes and pay with simulated test cards. Organizers publish events
and follow inventory and revenue.

The app is built strictly against [`API_CONTRACT.md`](./API_CONTRACT.md). It has no mock or demo
data: every screen shows real API data, or a loading, empty or error state.

Stack: Vite, React 19, TypeScript, react-router-dom and plain CSS. There are no UI or state
libraries.

## Prerequisites

- Node.js 20.19+ or 22.12+ (developed with Node 25) and npm.
- The TicketRace backend running behind its NGINX gateway at `http://localhost:8080`.
  The dev and preview servers proxy `/api/*` to the gateway and strip the `/api` prefix. For example,
  the browser calls `/api/events` and the gateway receives `GET /events`.

## Getting started

```bash
npm install
npm run dev        # http://127.0.0.1:5173
```

With the backend running (`TicketRace/application`: `.\tasks.ps1 up`), seed demo accounts and events through the real API:

```bash
node scripts/seed.mjs   # demo_organizer, demo_buyer + 6 events; password from DEMO_PASSWORD (required)
```

Production build and local preview:

```bash
npm run build      # type-check (tsc -b) + production bundle in dist/
npm run preview    # http://127.0.0.1:4173 (same /api proxy)
```

`npm run typecheck` runs the type-check on its own.

### Pointing at another gateway

Set `TICKETRACE_GATEWAY` to change the proxy target for both `dev` and `preview`. The default is
`http://localhost:8080`.

```bash
# Git Bash / macOS / Linux
TICKETRACE_GATEWAY=http://192.168.1.20:8080 npm run dev
```

```powershell
# PowerShell
$env:TICKETRACE_GATEWAY = 'http://192.168.1.20:8080'; npm run dev
```

You can also put it in a `.env.local` file (`TICKETRACE_GATEWAY=http://...`).

## Pages

| Route | Who | What |
|---|---|---|
| `/` | everyone | Hero search, category chips, featured events (the soonest ones with seats left), upcoming events |
| `/events` | everyone | Event grid with search, category, date range, venue, max price, "only available" and "include past" filters, plus sorting. The filters are kept in the URL. |
| `/events/:id` | everyone | Event details, section table (price, remaining, held, sold) and an interactive seat map that refreshes every 5 s. Buyers pick up to 6 seats, or a quantity with "best available", then reserve. |
| `/checkout?orders=id1,id2` | buyer | Order summary, a countdown to the hold expiry, the test payment cards, Pay and Release seats, a processing view, and the result (success, declined or mixed) |
| `/login`, `/register` | guests | Sign in, or create a buyer or organizer account |
| `/account` | signed in | Profile and session expiry. For buyers it also has the **My bookings** tab (filter by status, pay for or release held seats) and the **Payment history** tab. |
| `/account/bookings/:id` | buyer | Booking details with a status timeline and payment info |
| `/organizer` | organizer | **My events** (per-section inventory bars and sold revenue) and **Create event** |
| `*` | everyone | 404 page |

Features the backend does not offer are labelled as unavailable rather than faked: refunds after
purchase, editing or deleting events, and an admin role.

## Test payment methods

Payments are simulated (test mode). No real card data is ever collected.

| `payment_method` | Shown as | Result |
|---|---|---|
| `pm_card_visa` | Test Visa •••• 4242 | approves |
| `pm_card_mastercard` | Test Mastercard •••• 4444 | approves |
| `pm_card_declined` | Test card •••• 0002 | always declined, and the seats are released |

## How the booking flow maps to the API

- **Reserve.** The app sends one `POST /orders` per seat (at most 3 in flight), each with its own
  `Idempotency-Key`. A `202 PENDING` answer is polled through `GET /orders/{id}`. A
  `409 SEAT_UNAVAILABLE` is shown as "taken by someone else". If at least one seat is held, the app
  opens checkout.
- **Pay.** The app sends one `POST /orders/{id}/confirm` per held order, each with its own key.
  `202 PAYING` is polled every 1 s for up to 30 s. The `CONFIRMED`, `CANCELLED` (`PAYMENT_DECLINED`),
  `EXPIRED` and `409 NOT_CONFIRMABLE` answers are each shown per seat.
- **Idempotency.** A key is kept until the server gives a final answer, so retrying the same action
  (after a network error, or `503 SALES_PAUSED`, which the client retries automatically) never creates
  a second hold or charge.
- **Auth.** The JWT is stored in `localStorage`. Its payload is decoded only for display and routing
  (`sub`, `role`, `exp`). The app signs out automatically at `exp`. A `401 TOKEN_EXPIRED` or
  `UNAUTHENTICATED` clears the session and sends the user to `/login`.

## Project structure

```
src/
  api/          client.ts (fetch wrapper, ApiError, typed endpoint functions, polling), types.ts
  auth/         session.ts (token storage + JWT decode), AuthContext.tsx, guards.tsx
  components/   Header, Footer, Logo, Icon, Toast, StateViews (spinner/skeleton/empty/error),
                EventCard, EventArt (CSS-only placeholders), AvailabilityBar, SeatMap, StatusBadge
  lib/          format (Intl money/dates), errors, events, idempotency, concurrency,
                categories, paymentMethods, hooks, useAsync
  pages/        home, events, event (details + seat picker + reservation), checkout,
                auth, account (bookings, payments, booking details), organizer, NotFoundPage
  styles/       global.css (design tokens, base, buttons, forms, badges, tables)
```

Each component and page has a BEM-style stylesheet next to it.
