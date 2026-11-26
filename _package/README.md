# Dilara Imamverdiyeva – API layer

**You own:** how a client talks to TicketRace – registration and login, the order endpoints, the Idempotency-Key, the error format, the NGINX gateway – and the load generator that measures it. Full list: `MY_FILES.txt`.

## Beginner explanation
The API is the front desk. It checks who you are (a JWT token after login; passwords stored as bcrypt hashes), checks your request, and makes sure that pressing "buy" twice creates one order: the Idempotency-Key is a receipt number the app reuses when it retries. NGINX is the door in front of two identical front desks; if one desk is closed it sends you to the other.

## Your files explained
| File | What it does |
|---|---|
| `application/services/order_service/auth_api.py` | `POST /auth/register` (bcrypt cost 12 in a thread; the PRIMARY KEY on username makes 100 parallel registrations of one name end with exactly 1 success) and `POST /auth/login` (JWT, 30 min). |
| `application/services/order_service/orders_api.py` | `POST /orders` (Idempotency-Key; one transaction: key + order + Saga start + outbox), `GET /orders/{id}` (owner only), `DELETE /orders/{id}` (release); confirm returns 501 (backlog). |
| `application/services/order_service/waiters.py` | waits up to 5 s inside the request for the Saga result; woken by the `tr.notify` broadcast; 1 s safety poll. |
| `application/libs/trcommon/auth.py`, `http.py`, `idempotency.py` | JWT and roles (401/403); error JSON, request IDs, HTTP metrics; request hashing and stored keys. |
| `application/gateway/nginx.conf` | routing, round robin over replicas, passive health checks; a 503 does not take a replica out (found in the experiments). |
| `application/contracts/openapi.yaml`, `ERRORS.md` | the frozen HTTP contract and error codes. |
| `application/tools/loadkit.py`, `tools/experiments/run.py` | open-loop load generator (fixed rate, honest latency), client retry policy (FT-3); flash, steady and browse experiments. |
| `application/tests/e2e/test_e2e_flows.py`, `tests/unit/test_unit_core.py` | end-to-end tests through NGINX and unit tests. |

## Requirements and evidence you present
FR-01, FR-04 (API part) · SAF-4 (100 parallel registrations → 1 success), SEC-1 (401 on every state-changing endpoint, 30-minute tokens), PERF-4, LIV-3, SCL-1, FT-3 (client policy) – and the ones **not met**: LIV-2, PERF-1, PERF-2 (explain why). Evidence: `phase-2/evidence/tests/`, `phase-2/evidence/experiments/{flash,steady,browse,scale}/`, `phase-2/REQUIREMENT_STATUS.md`.

## Likely instructor questions
* *How is POST idempotent?* The Idempotency-Key is stored in the same transaction as the order; concurrent duplicates hit the primary key; the same key with a different body gives 422.
* *Why does NGINX not retry POST?* It cannot know whether the first attempt committed; the client retries with the same key instead.
* *Why are LIV-2 and PERF-2 not met?* Each hold commits about a dozen replicated rows and all three database "nodes" share one laptop CPU; at 200 holds/s the requests queue (p95 ≈ 85 s). Correctness held: 0 double sales in every run.

## Run and test your components

```powershell
cd application
.\tasks.ps1 up        # whole system (Docker Desktop running)
.\tasks.ps1 test      # all 45 tests
docker compose --profile tools run --rm tests pytest -q tests/e2e tests/unit
```

## Git

```bash
git switch -c phase2/dilara-review v0.2-phase2-baseline
# edit ONLY files listed in MY_FILES.txt, then
git commit -m "review(api): <what you checked or changed> (<requirement IDs>)"
git push -u origin phase2/dilara-review     # pull request into main, reviewer: Habib
```

## My contribution (fill in truthfully)

The code in this package was implemented with AI assistance (Claude) as part of the Phase 2 baseline.
* What I reviewed and now understand: …
* What I ran and tested myself (commands, results): …
* What I changed or improved (commits): …
