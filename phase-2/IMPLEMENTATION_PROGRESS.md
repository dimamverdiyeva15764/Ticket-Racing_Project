# Implementation Progress Log

Newest entry first. Each entry: date, step, what changed, what was verified (with command and result), what is still open.

---

## 25 Nov 2026 – Phase 2 baseline verified (tag v0.2-phase2-baseline)

* **Changed:** FT-3 (no re-execution after a broken COMMIT; client retry policy; client-side transaction deadline), browse experiment with 30 s warm-up, requirement status written into all requirement documents, current-architecture diagram, report rebuilt from evidence.
* **Verified:** `pytest` 45 passed; node-kill 10–12, partition 3, two-down 3 all met; `set_status.py` → FR 6/12, NFR 21/41.
* **Open (unassigned):** `phase-2/BACKLOG.md` – FR-05, 07, 08, 10, 11, 12; LIV-2, PERF-1, PERF-2, SCL-2, SCL-4, AVL-2 measured but not met.

## 25 Nov 2026 – Step 1: Phase 2 design documents

**Changed**
* Created the `TicketRace/` repository structure and design documents: initial analysis, language selection, architectural decisions (AD-01 … AD-18), Saga design, bonus extensions, failure scenarios (F-01 … F-17), FR and NFR specifications, traceability matrix, feature status, architecture explanation, Mermaid diagrams (context, containers, components ×3, final architecture, deployment, business process, 12 sequences, 4 state machines, database), Phase 2 plan.

**Verified**
* Nothing executable exists yet. No requirement is *Finished*: FR 0/12, NFR 0/41.
* Mermaid diagrams have **not yet been render-checked** (no renderer installed). They will be validated with `@mermaid-js/mermaid-cli` once installation is approved.

**Open**
* Gate 1: team review of the design (especially AD-02 three services and the ownership table).
* Phase 2 deadline.
* Docker Desktop must be running before Step 2 (M0).
