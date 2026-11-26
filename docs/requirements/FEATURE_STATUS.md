# Feature Status

*Updated only from tests that actually ran. Last update: 25 Nov 2026 – Phase 2 baseline, verified on the running system).*

## Summary

| Category | Total | Finished | In progress | Not started | Completion | Phase 2 minimum | Met? |
|---|---|---|---|---|---|---|---|
| Functional | 12 | 6 | 2 | 4 | 50 % | 6 (50 %) | **Yes** |
| Non-functional | 41 | 21 | 9 | 11 | 51.2 % | 21 (≥ 50 %) | **Yes** |

Completion = verified *Finished* ÷ total × 100.

## Functional

| ID | Short name | P2 | Status | Evidence |
|---|---|---|---|---|
| FR-01 | Register / log in | ✔ | Finished | phase-2/evidence/tests/pytest_output.txt: test_register_login_and_wrong_password |
| FR-02 | Publish event | ✔ | Finished | phase-2/evidence/tests/pytest_output.txt: test_publish_creates_seats_one_range_per_section_and_browse |
| FR-03 | Browse availability | ✔ | Finished | phase-2/evidence/tests/pytest_output.txt: test_publish_creates_seats…_and_browse, test_invalid_event_is_rejected |
| FR-04 | Hold seat 120 s | ✔ | Finished | phase-2/evidence/tests/pytest_output.txt: test_hold_shows_on_seat_map…, test_best_available…; phase-2/evidence/experiments/flash/ |
| FR-05 | Confirm with payment | ✔ | Not started | designed (docs/design/SAGA.md); payment stubs only; confirm returns 501 |
| FR-06 | Release / expiry | ✔ | Finished | phase-2/evidence/tests/pytest_output.txt: test_release_frees_seat_and_is_idempotent, test_sweeper…; phase-2/evidence/experiments/expiry/ |
| FR-07 | My tickets, sales summary | ◐ | Not started | – |
| FR-08 | Replicated KV service | ✔ | Not started | schema only |
| FR-09 | Commands on durable queues | ✔ | Finished | phase-2/evidence/tests/pytest_output.txt: test_outbox_row_is_published_with_confirm…, test_command_handler_writes_reply… |
| FR-10 | Retries, DLQ, replay | ✔ | In progress | delivery limit 5 + DLQ verified (test_invalid_message_goes_to_dead_letter_queue); retry queues and replay tool missing |
| FR-11 | Load shedding | ✔ | Not started | – |
| FR-12 | Flash-sale sim + health view | – | In progress | load generator and audit tool exist; health view missing |

## Non-functional

| ID | P2 | Status | ID | P2 | Status | ID | P2 | Status |
|---|---|---|---|---|---|---|---|---|
| SAF-1 | ✔ | Finished | PERF-4 | – | Finished | FT-4 | ✔ | Finished |
| SAF-2 | ✔ | Not started | PERF-5 | ✔ | Not started | FT-5 | ✔ | Not started |
| SAF-3 | ✔ | Not started | SCL-1 | ✔ | Finished | FT-6 | ✔ | Finished |
| SAF-4 | ✔ | Finished | SCL-2 | – | In progress | FT-7 | ✔ | Not started |
| SAF-5 | ✔ | In progress | SCL-3 | – | Finished | SEC-1 | ✔ | Finished |
| SAF-6 | ✔ | Not started | SCL-4 | – | In progress | SEC-2 | ✔ | In progress |
| LIV-1 | ✔ | Finished | AVL-1 | ✔ | Finished | SEC-3 | – | Not started |
| LIV-2 | ✔ | In progress | AVL-2 | ✔ | In progress | SEC-4 | – | Not started |
| LIV-3 | ✔ | Finished | AVL-3 | – | Finished | SEC-5 | – | Not started |
| LIV-4 | – | Finished | AVL-4 | – | Finished | MNT-1 | ✔ | Finished |
| LIV-5 | ✔ | Not started | FT-1 | ✔ | Finished | MNT-2 | ◐ | Finished |
| PERF-1 | ✔ | In progress | FT-2 | ✔ | Finished | MNT-3 | ◐ | Finished |
| PERF-2 | ✔ | In progress | FT-3 | – | Finished | MNT-4 | ◐ | In progress |
| PERF-3 | ✔ | Not started | | | | MNT-5 | ✔ | Finished |

✔ Phase 2 scope (27) · ◐ stretch (3) · – later (11)

Full definitions: [`FUNCTIONAL_REQUIREMENTS.md`](FUNCTIONAL_REQUIREMENTS.md), [`NONFUNCTIONAL_REQUIREMENTS.md`](NONFUNCTIONAL_REQUIREMENTS.md). Traceability: [`REQUIREMENT_TRACEABILITY.md`](REQUIREMENT_TRACEABILITY.md).
