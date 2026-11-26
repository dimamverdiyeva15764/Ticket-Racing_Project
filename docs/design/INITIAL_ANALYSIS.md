# Initial Analysis

*Written 25 Nov 2026, before any code exists. Everything stated as a fact below comes from a document in `Desktop\Hub`. Anything we inferred is marked **(assumption)**.*

## 1. Materials inspected

| File | Type | What it contains |
|---|---|---|
| `INFT6000-Project-phase1 (1).pdf` | Instructor brief | Phase 1 deliverable: FRs, rigorous NFRs **each mapped to the syllabus minimum criteria**, implementation strategy, a System Context diagram and a Component diagram, PDF only. |
| `Phase+1_Group4 (1).pdf` | Our Phase 1 report (graded 70 %) | TicketRace on Cassandra 5.0 + RabbitMQ; 12 FRs; 41 NFRs in 8 groups; mapping to MC-1…MC-10; C4 diagrams L1–L3; 13 references. |
| `Screenshot 2026-11-25 105044.png` | LMS page, Project-Phase2 | *"just submit a summary report as pdf about what is accomplished. Expectation to submit at least 50% of the functional requirements and 50% of the nonfunctional requirements"* |
| `INFT6000_Phase2_Group4_TicketRace_Report.docx` | Our Phase 2 draft (24 Nov) | Moves to CockroachDB v26.2; chapters 1–7 designed; every result is "TBC"; states that no implementation existed. |
| `INFT6000_Phase2_Group4_TicketRace_Task_Distribution.docx` | Our team plan (24 Nov) | Contracts (HTTP, messages, DDL, payment, errors), repo layout, Git rules, checkpoints CP0–CP6, per-student sections. |
| `INFT6000-HW3 (2).pdf` | Separate assignment | NoSQL deep dive with a live chaos-testing demo. Not part of this project, but its demo overlaps scenario S2. |
| `HW4 (2).md` | Our brief to the assistant | The working instructions this repository follows. |
| `INFT6000_Phase1_Group4_TicketRace_Presentation (3).pptx` | Phase 1 slides | **Not yet reviewed** – text extraction has not been approved yet. |

## 2. What the instructor requires (verbatim sources only)

1. **Phase 1:** NFRs are the "critical focus area"; every NFR must map to a syllabus minimum criterion; System Context and Component diagrams.
2. **Phase 2:** a summary PDF of what is accomplished, **≥ 50 % of FRs and ≥ 50 % of NFRs**.
3. **Minimum criteria MC-1 … MC-10** – known to us only through our Phase 1 report (Table C-1): replicated distributed KV service, message processing, partitioning, replication, failure recovery, documented consistency model, idempotent APIs, dead-letter queues, circuit breakers, load shedding.
4. **Bonus extensions** (5 % each, max 10 %) – quoted in `HW4 (2).md`: Raft-based leader election; consistent-hashing sharding; metrics and controlled failure injection; HA / scalability / security management; containers or Kubernetes; microservices transactional management patterns.
5. **Instructor advice after Phase 1** (as reported by the team in `HW4 (2).md`; the written feedback itself is not in the folder): concerns about consistency → move to CockroachDB; investigate the Saga pattern; identify realistic failure scenarios and implement solutions.

## 3. Thresholds we must meet

| Category | Total (Phase 1) | 50 % minimum | Our Phase 2 target |
|---|---|---|---|
| Functional requirements | 12 (FR-01 … FR-12) | **6** | 10 (83 %) |
| Non-functional requirements | 41 (SAF 6, LIV 5, PERF 5, SCL 4, AVL 4, FT 7, SEC 5, MNT 5) | **21** (20.5 rounded up) | 27 (66 %) |

The denominators stay 12 and 41. We will not split, merge or drop requirements to change the percentage.

## 4. State of the existing project

* **No source code exists** – not in the folder and (confirmed by the team) not in the GitHub repository.
* **No Cassandra implementation ever existed.** `docs/history/original-cassandra/` therefore holds only the Phase 1 design. We will not present a rebuilt version as "the original".
* The Phase 2 draft and the Task Distribution document are good designs and are reused here. Two things change (see `ARCHITECTURAL_DECISIONS.md`): the system is split into three services with their own data so that the Saga is genuine, and reliable messaging uses the Transactional Outbox and Inbox patterns.
* Machine: Docker 29.9 installed but the engine was not running; Python 3.13, Java 21, Node 25, Git available; **14.9 GB RAM**, 16 logical cores (Phase 1 assumed ≥ 16 GB).

## 5. Weaknesses in Phase 1 (our own reading – the written feedback is missing)

| # | Weakness | Evidence in Phase 1 | How the new design answers it |
|---|---|---|---|
| W1 | Several consistency models to defend at once | LWT (linearizable) for seats, `LOCAL_ONE` for browsing, last-write-wins on clocks for KV (Table C-3) | One model: serializable transactions everywhere; stale reads only where explicitly chosen and documented |
| W2 | Correctness depended on NTP clocks | TTL holds and LWW KV writes need synchronised clocks (fault model, SAF-6) | Hold expiry is checked with the database's transaction timestamp; KV uses version numbers, not timestamps |
| W3 | Thin Saga | Hold→pay→confirm inside one worker; no persistent Saga state; a crash between steps relied on redelivery only | Persistent Saga orchestrator with explicit states, timers, compensation and recovery |
| W4 | No answer to "commit succeeded but the message was never sent" | Publish happened after the database write, outside any transaction | Transactional Outbox |
| W5 | Very large NFR surface | 41 NFRs, several unrealistic for a lab (TLS, 4th node joining, 3-h hint window, rolling restarts) | Kept all 41 (no redefinition), but Phase 2 scope is the 27 we can verify honestly |
| W6 | Weak bonus choice | B1 "containers" – almost every project uses Docker anyway | B1 is now transactional patterns, which is code we write |
| W7 | Diagram elements that were never meant to be built | Redis, Pumba, TLS appeared in later drafts | Diagrams mark *planned* vs *implemented* separately |

## 6. Missing information

| Item | Why it matters | Blocking? |
|---|---|---|
| Phase 2 deadline | Decides how many milestones fit before the report | **Yes, for scheduling** |
| Written Phase 1 feedback | We must not guess what "consistency" meant | No – treated as an assumption until provided |
| Syllabus (MC-1…MC-10 wording, bonus wording, final grading) | Traceability must cite the real source | No – Phase 1 Table C-1 used meanwhile |
| Lecture slides | To align with the course's failure models and terminology | No |
| Phase 1 presentation content | To keep slide-level continuity | No |

## 7. Course concepts this project must show

*(inferred from Phase 1 Table C-1 and its references – to be checked against the syllabus)*

Replication · partitioning · consensus (Raft) · consistency models (serializability, linearizability, CAP, PACELC) · failure models and failure detection · fault tolerance and recovery · reliable messaging (at-least-once, idempotency, dead-letter queues) · distributed transactions (2PC vs Saga) · load shedding and circuit breakers · physical and logical time (hybrid logical clocks in CockroachDB).
