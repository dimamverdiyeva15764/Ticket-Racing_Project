# Phase 2 Plan

*Approved scope for Step 1 on 25 Nov 2026. Updated after each gate.*

## 1. Goal

Submit a summary PDF showing **genuinely verified** progress: **≥ 6 of 12 FRs** and **≥ 21 of 41 NFRs**, counted separately (instructor's Phase 2 instruction). Target with margin: 10 FRs and 27 NFRs.

**Deadline: unknown – please provide.** The milestone order below is fixed; how far we get before writing the report depends on the date.

## 2. Milestones

Each milestone ends at a **gate**: the team reviews, the tests are run, evidence is saved, and only then are requirements marked *Finished*.

| # | Milestone | Main deliverables | Requirements it can finish | Cumulative FR / NFR (if all pass) |
|---|---|---|---|---|
| M0 | Infrastructure skeleton | Compose: 3 CockroachDB nodes + init job, RabbitMQ with definitions, NGINX, three empty services with `/health`, migrations for three databases, `.env.example`, task runner | MNT-1, MNT-3 ◐, MNT-2 ◐ | 0 / 1–3 |
| M1 | Accounts and catalogue | Auth (register, login, JWT, roles); publish event with range splits; browse | FR-01, 02, 03 · SAF-4, SEC-1, SEC-2, PERF-1 | 3 / 5–7 |
| M2 | Messaging + hold path | Shared library: `run_txn`, outbox + relay, inbox + consumer; Saga states RESERVING / HELD / RELEASING / EXPIRED / REJECTED; inventory reserve, release, sweeper; idempotency keys | FR-04, 06, 09 · SAF-1, SAF-3, SAF-5, LIV-1, LIV-3, PERF-2, FT-6 | **6** / 12–14 |
| M3 | Purchase Saga | LOCKING → AUTHORISING → CONFIRMING → COMPLETED; VOIDING; payment-service, provider mock, circuit breaker; audit tool | FR-05 · SAF-2, LIV-2, LIV-5, PERF-3, FT-5 | 7 / 17–19 |
| M4 | Resilience features | Retry queues, DLQ, replay tool; admission control; KV service; crash points | FR-08, 10, 11 · SAF-6, FT-4, FT-7, PERF-5 | 10 / **21**–23 |
| M5 | Experiments S1–S5 | Load generator; fault scripts; 3 runs per experiment; CSV + charts | AVL-1, AVL-2 (risk), FT-1, FT-2, SCL-1, MNT-5 | 10 / 26–29 |
| M6 | Report | Diagrams redrawn to match the code; requirement tables from evidence; PDF + editable source | – | – |

**Observation:** the FR threshold is reached at M2, but the **NFR threshold is only reached at M4**. If time is short, M5 experiments are what provide the margin, so M0–M4 must not slip.

## 3. Who does what (updated for the three-service architecture)

The Task Distribution document (24 Nov) assigned an API/worker split. The new architecture keeps each person's area as close as possible:

| Student | Area | Requirements owned | Experiment |
|---|---|---|---|
| **Dilara Imamverdiyeva** | order-service API: auth, idempotency keys, order endpoints, KV service; NGINX; load generator; Grafana dashboards (B2) | FR-01, FR-08, (FR-07) · SAF-4, SAF-6, PERF-1, SCL-1, SEC-1, SEC-2 | S5 performance |
| **Ali Pashayev** | CockroachDB cluster, migrations, `run_txn`; inventory-service: catalog, range splits, seat engine, sweeper | FR-02, FR-03, FR-04, FR-06 · SAF-1, SAF-3, LIV-1, LIV-3, PERF-2, MNT-5 | S1 concurrency |
| **Habib Hasanov** | RabbitMQ topology; shared messaging library (outbox, relay, inbox, consumer, retries, DLQ, replay tool); admission control; Docker Compose and task runner; final PDF | FR-09, FR-10, FR-11 · SAF-5, FT-4, FT-6, FT-7, PERF-5, MNT-1 | S3 crashes / redelivery |
| **Vusat Ahmadzada** | Saga orchestrator and recovery loop; payment-service; provider mock; circuit breaker; fault scripts; audit tool | FR-05 · SAF-2, LIV-2, LIV-5, PERF-3, AVL-1, AVL-2, FT-1, FT-2, FT-5 | S2 database failure, S4 payment failure |

Each person writes the report section and contribution statement for their own area. **Every statement must describe what that person actually did and verified.**

## 4. Definition of Done (per requirement)

1. Code merged into the main branch via a reviewed pull request.
2. At least one automated test whose docstring names the requirement ID, passing on the tagged build.
3. Evidence saved: `phase-2/evidence/<ID>_<what>.<ext>` (test output, screenshot, CSV), with Git commit hash and image tags.
4. `docs/requirements/FEATURE_STATUS.md` updated with the evidence path.
5. If a target is missed, the requirement stays *In progress* and the report says why.

## 5. Experiments (M5)

| ID | Question | Owner | Requirements |
|---|---|---|---|
| S1 | Does exactly one buyer win each seat under a flash crowd, and how fast? | Ali | SAF-1, LIV-3, PERF-2 |
| S2 | What happens when one / two database nodes fail or are partitioned? | Vusat | AVL-1, AVL-2, FT-1, FT-2 |
| S3 | Do crashes of services, the orchestrator or the broker lose or duplicate work? | Habib | FT-4, FT-6, FT-7, SAF-5, LIV-5 |
| S4 | Do payment failures, late successes and outages keep database and payments consistent? | Vusat | SAF-2, FT-5, PERF-3 |
| S5 | Latency under normal load, overload behaviour, scaling 1 → 3 | Dilara | PERF-1, PERF-2, PERF-5, SCL-1 |

Procedure: clean start → 30 s warm-up → 120 s measurement → audit → 3 runs. A target counts as met only if all 3 runs meet it.

## 6. Report outline (M6, from the brief §19)

Cover · overview · Phase 2 objectives · accomplishments · improvements since Phase 1 · Cassandra → CockroachDB · current implemented architecture · target architecture (if different) · FR progress table · NFR progress table · bonus extensions status · implementation evidence · testing summary · failures and solutions · remaining work · conclusion. PDF produced from HTML with headless Microsoft Edge; editable source kept in `editable-report-source/`.

## 7. Open items

| Item | Owner | Needed by |
|---|---|---|
| Phase 2 deadline | team | now |
| Start Docker Desktop on the build machine | Habib | M0 |
| Confirm CockroachDB licensing rules for a 3-node cluster (official docs) | Ali | M0 |
| Team agreement on the three-service split and the updated ownership table | all | Gate 1 |
| Phase 1 written feedback, syllabus, lecture slides (if available) | team | before M6 |
| Permission to read the Phase 1 presentation (.pptx) | Habib | before M6 |
