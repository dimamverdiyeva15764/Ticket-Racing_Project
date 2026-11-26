# Requirement Status – Phase 2 baseline (verified)

Functional: **6 / 12 = 50 %** (minimum 6 – met).  Non-functional: **21 / 41 = 51.2 %** (minimum 21 – met).

*Finished* = implemented, executed and passing its acceptance criterion in every counted run. Measured-but-missed targets are *In progress* and listed in `BACKLOG.md`. Experiment verdicts: `evidence/experiments/SUMMARY.md`.

| ID | Status | Evidence |
|---|---|---|
| FR-01 | Finished | phase-2/evidence/tests/pytest_output.txt: test_register_login_and_wrong_password |
| FR-02 | Finished | phase-2/evidence/tests/pytest_output.txt: test_publish_creates_seats_one_range_per_section_and_browse |
| FR-03 | Finished | phase-2/evidence/tests/pytest_output.txt: test_publish_creates_seats…_and_browse, test_invalid_event_is_rejected |
| FR-04 | Finished | phase-2/evidence/tests/pytest_output.txt: test_hold_shows_on_seat_map…, test_best_available…; phase-2/evidence/experiments/flash/ |
| FR-05 | Not started | designed (docs/design/SAGA.md); payment stubs only; confirm returns 501 |
| FR-06 | Finished | phase-2/evidence/tests/pytest_output.txt: test_release_frees_seat_and_is_idempotent, test_sweeper…; phase-2/evidence/experiments/expiry/ |
| FR-07 | Not started | – |
| FR-08 | Not started | schema only |
| FR-09 | Finished | phase-2/evidence/tests/pytest_output.txt: test_outbox_row_is_published_with_confirm…, test_command_handler_writes_reply… |
| FR-10 | In progress | delivery limit 5 + DLQ verified (test_invalid_message_goes_to_dead_letter_queue); retry queues and replay tool missing |
| FR-11 | Not started | – |
| FR-12 | In progress | load generator and audit tool exist; health view missing |
| SAF-1 | Finished | phase-2/evidence/tests/pytest_output.txt: 200 concurrent holds → 1 winner, 50-buyer e2e race; phase-2/evidence/experiments/flash/ 0 double sales in 5 runs |
| SAF-2 | Not started | needs FR-05 |
| SAF-3 | Not started | release part verified; confirm part needs FR-05 |
| SAF-4 | Finished | phase-2/evidence/tests/pytest_output.txt: test_100_concurrent_registrations… |
| SAF-5 | In progress | holds + redelivery verified; bookings/charges need FR-05 |
| SAF-6 | Not started | needs FR-08 |
| LIV-1 | Finished | phase-2/evidence/experiments/expiry/run1: 20/20 released, max 3.9 s after expiry |
| LIV-2 | In progress | measured NOT met: phase-2/evidence/experiments/flash/ max 6–26 s (target 5 s) |
| LIV-3 | Finished | phase-2/evidence/experiments/flash/ runs 3–5: all 500 seats held after 19.5 / 7.4 / 21.5 s |
| LIV-4 | Finished | phase-2/evidence/experiments/node-kill/ runs 10–12: all nodes live, 0 under-replicated ranges |
| LIV-5 | Not started | needs FR-05 |
| PERF-1 | In progress | measured NOT met: phase-2/evidence/experiments/browse/ runs 4–6 p95 1047 / 19261 / 8 ms |
| PERF-2 | In progress | measured NOT met: phase-2/evidence/experiments/steady/ p95 ≈ 85 s at 200 holds/s |
| PERF-3 | Not started | needs FR-05 |
| PERF-4 | Finished | phase-2/evidence/experiments/flash/ runs 3–5: 0.00 % technical errors |
| PERF-5 | Not started | needs FR-11 |
| SCL-1 | Finished | phase-2/evidence/experiments/scale/run1: 1 → 3 replicas under load, 0 errors |
| SCL-2 | In progress | measured NOT met: phase-2/evidence/experiments/contention/ ratio 4.29 / 3.82 / 2.14 |
| SCL-3 | Finished | phase-2/evidence/experiments/add-node/run1: 4th node joined under load, 0 errors |
| SCL-4 | In progress | measured NOT met: phase-2/evidence/experiments/steady/ (8 events, PERF-2 not met) |
| AVL-1 | Finished | phase-2/evidence/experiments/node-kill/ runs 10–12 (see SUMMARY.md) |
| AVL-2 | In progress | measured NOT met: phase-2/evidence/experiments/two-down/ holds fail fast and safely, browsing fails too |
| AVL-3 | Finished | phase-2/evidence/experiments/replica-kill/, phase-2/evidence/experiments/restart-times/ (NGINX 6.8 s, broker 6.6 s) |
| AVL-4 | Finished | phase-2/evidence/experiments/rolling/run1: 100 % success |
| FT-1 | Finished | phase-2/evidence/experiments/node-kill/ 10–12, partition/run3, two-down/run3 (safe with f=2) |
| FT-2 | Finished | phase-2/evidence/experiments/node-kill/ 10–12: writes normal again within seconds |
| FT-3 | Finished | phase-2/evidence/tests/pytest_output.txt: test_broken_commit_is_not_re_executed, test_connection_broken_before_commit_is_retried, test_client_retries_at_most_three_times…, test_statement_timeout… |
| FT-4 | Finished | phase-2/evidence/experiments/replica-kill/run1: holds 99.83 %, reads 99.92 % |
| FT-5 | Not started | needs FR-05 |
| FT-6 | Finished | phase-2/evidence/tests/pytest_output.txt: outbox tests; phase-2/evidence/experiments/crash-publish/run1: crash after commit, 0 lost |
| FT-7 | Not started | needs FR-10 |
| SEC-1 | Finished | phase-2/evidence/tests/pytest_output.txt: test_state_changing_requests_need_authentication, token tests |
| SEC-2 | In progress | roles verified (test_roles_are_enforced); namespaces need FR-08 |
| SEC-3 | Not started | – |
| SEC-4 | Not started | – |
| SEC-5 | Not started | – |
| MNT-1 | Finished | phase-2/evidence/experiments/clean-start/run1: 13 containers healthy after 32 s |
| MNT-2 | Finished | phase-2/evidence/tests/pytest_output.txt: test_configuration_comes_from_environment; application/contracts/CONFIG.md |
| MNT-3 | Finished | application/database/migrations verified twice on v26.4.1; crdb-init applies each once |
| MNT-4 | In progress | JSON logs + metrics; dashboards and breaker metric missing |
| MNT-5 | Finished | phase-2/evidence/tests/pytest_output.txt: coverage seats 94 %, consumer 92 %, outbox 92 %; scripted race and failure experiments |
