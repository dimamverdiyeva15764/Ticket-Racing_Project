# Programming Language Selection

**Decision: Python 3.12 with FastAPI** (confirmed by the team on 25 Nov 2026).

## 1. Weighted decision matrix

Scores 1 (poor) – 5 (excellent). Weights reflect the brief: learning difficulty and explainability matter most because the team must defend every line.

| Criterion | Weight | Python / FastAPI | Go | Java / Spring Boot | TypeScript / NestJS |
|---|---|---|---|---|---|
| Learning difficulty for our team | 15 % | **5** | 3 | 2 | 3 |
| Ease of explaining code in a presentation | 10 % | **5** | 4 | 2 | 3 |
| Compatibility with our existing plan and contracts | 10 % | **5** | 2 | 1 | 2 |
| CockroachDB integration and serializable retries | 10 % | 4 – psycopg 3, own 20-line retry loop | **5** – `cockroach-go` `crdb.ExecuteTx` | 4 – JDBC + Spring Retry | 3 – `pg` + own loop |
| Saga, outbox, inbox implementation | 10 % | 4 – written by hand, fully visible | 4 | **5** – mature libraries (Axon, Eventuate) but hidden logic | 3 |
| RabbitMQ integration (confirms, manual ack) | 8 % | 4 – aio-pika | 4 – amqp091-go | **5** – Spring AMQP | 4 – amqplib |
| Concurrency model | 7 % | 3 – asyncio, one event loop per process | **5** – goroutines | 4 – threads / virtual threads | 3 – event loop |
| Performance and resource use | 5 % | 3 | **5** | 3 | 3 |
| Testing tools | 5 % | **5** – pytest | 4 | **5** – JUnit, Testcontainers | 4 – Jest |
| Observability (metrics, logs) | 5 % | 4 – prometheus-client | **5** | **5** – Micrometer | 4 |
| Containerisation | 5 % | 4 | **5** – static binary | 3 – larger images | 4 |
| Development speed | 5 % | **5** | 3 | 3 | 4 |
| Maintainability, readability | 5 % | **5** | 4 | 3 | 4 |
| **Weighted score** | 100 % | **4.42** | 3.86 | 3.15 | 3.21 |

Calculation: Σ(weight × score). Example Python: 0.15·5 + 0.10·5 + 0.10·5 + 0.10·4 + 0.10·4 + 0.08·4 + 0.07·3 + 0.05·3 + 0.05·5 + 0.05·4 + 0.05·4 + 0.05·5 + 0.05·5 = 4.42.

## 2. Why Python is the best choice for us

1. **The team can read it.** A FastAPI endpoint, a SQL string and an `async def` handler are close to pseudo-code, which makes them easy to show on a slide and explain in Q&A.
2. **Everything is visible.** We write the transaction retry loop, the outbox relay, the inbox check and the Saga state machine ourselves in plain Python. Nothing important is hidden in a framework, so we can say exactly what our team implemented (important for the bonus claim).
3. **Our contracts, task plan and draft report already assume Python.** No rework.
4. **Performance is sufficient.** The bottleneck under contention is the database (one serializable transaction per seat), not the language.

## 3. Why the alternatives are less suitable

* **Go** – technically the strongest (cheap goroutines, `crdb.ExecuteTx` built for CockroachDB, tiny images). Rejected only because the team would learn a new language and its error-handling style during the project. Would be our choice for a production system.
* **Java / Spring Boot** – very mature messaging and Saga frameworks, but much of the behaviour is configured by annotations and hidden in the framework, which is hard to explain. Heavy on memory (≈ 300–500 MB per instance); with six service instances on a 14.9 GB host, that matters.
* **TypeScript / NestJS** – reasonable, but no advantage over Python for our team and fewer mature CockroachDB examples.
* **Mixing languages** – no architectural benefit here; it would double the toolchain to learn.

## 4. What the team must learn first

| Topic | Needed for | Time |
|---|---|---|
| `async` / `await` and the asyncio event loop | every service | 2 h |
| FastAPI: routers, dependencies, Pydantic models | HTTP endpoints, validation | 2 h |
| psycopg 3: connection pool, transactions, parameterised SQL | database access | 2 h |
| SQL transactions and SQLSTATE codes 40001 / 40003 | retries, ambiguous commits | 1 h |
| aio-pika: channels, publisher confirms, manual ack | messaging | 2 h |
| pytest + pytest-asyncio | tests | 1 h |
| Docker Compose basics | running the system | 1 h |

The learning module in `learning/` will teach exactly these, using our own code.

## 5. Frameworks and libraries

| Library | Purpose |
|---|---|
| FastAPI, Uvicorn, Pydantic 2 | HTTP services and request validation |
| psycopg[binary,pool] 3.2 | CockroachDB access over the PostgreSQL wire protocol; async connection pool |
| aio-pika 9 | RabbitMQ (AMQP 0-9-1) client |
| httpx | HTTP client (payment calls, load generator, tests) |
| PyJWT, bcrypt | Authentication |
| prometheus-client | Metrics endpoint `/metrics` (bonus B2) |
| pytest, pytest-asyncio, pytest-cov | Tests and coverage |

**No ORM.** We write SQL directly so that every query in the report is the query that actually runs.

## 6. Migration of existing code

Not applicable – there is no existing code.

## 7. How this choice affects the architecture

* One Uvicorn process per container; **we scale by running more containers**, not more threads (matches the stateless-service design).
* Background work (outbox relay, Saga recovery, hold sweeper) runs as asyncio tasks inside the service process, started in FastAPI's `lifespan`. If the container dies, the task dies with it; another replica continues because all state is in the database.
* CPU-heavy work (bcrypt hashing) is moved to a thread pool so it does not block the event loop.
