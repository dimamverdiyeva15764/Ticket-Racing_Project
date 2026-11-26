"""Writes the VERIFIED requirement status (decided from phase-2/evidence) into all requirement documents
so they cannot contradict each other, and generates phase-2/REQUIREMENT_STATUS.md.

    python phase-2/report-source/set_status.py
"""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
T, E = "phase-2/evidence/tests/pytest_output.txt", "phase-2/evidence/experiments/"
F, P, N = "Finished", "In progress", "Not started"

FR = {  # id: (status, evidence)
    "FR-01": (F, f"{T}: test_register_login_and_wrong_password"),
    "FR-02": (F, f"{T}: test_publish_creates_seats_one_range_per_section_and_browse"),
    "FR-03": (F, f"{T}: test_publish_creates_seats…_and_browse, test_invalid_event_is_rejected"),
    "FR-04": (F, f"{T}: test_hold_shows_on_seat_map…, test_best_available…; {E}flash/"),
    "FR-05": (N, "designed (docs/design/SAGA.md); payment stubs only; confirm returns 501"),
    "FR-06": (F, f"{T}: test_release_frees_seat_and_is_idempotent, test_sweeper…; {E}expiry/"),
    "FR-07": (N, "–"),
    "FR-08": (N, "schema only"),
    "FR-09": (F, f"{T}: test_outbox_row_is_published_with_confirm…, test_command_handler_writes_reply…"),
    "FR-10": (P, "delivery limit 5 + DLQ verified (test_invalid_message_goes_to_dead_letter_queue); retry queues and replay tool missing"),
    "FR-11": (N, "–"),
    "FR-12": (P, "load generator and audit tool exist; health view missing"),
}
NFR = {
    "SAF-1": (F, f"{T}: 200 concurrent holds → 1 winner, 50-buyer e2e race; {E}flash/ 0 double sales in 5 runs"),
    "SAF-2": (N, "needs FR-05"), "SAF-3": (N, "release part verified; confirm part needs FR-05"),
    "SAF-4": (F, f"{T}: test_100_concurrent_registrations…"),
    "SAF-5": (P, "holds + redelivery verified; bookings/charges need FR-05"),
    "SAF-6": (N, "needs FR-08"),
    "LIV-1": (F, f"{E}expiry/run1: 20/20 released, max 3.9 s after expiry"),
    "LIV-2": (P, f"measured NOT met: {E}flash/ max 6–26 s (target 5 s)"),
    "LIV-3": (F, f"{E}flash/ runs 3–5: all 500 seats held after 19.5 / 7.4 / 21.5 s"),
    "LIV-4": (F, f"{E}node-kill/ runs 10–12: all nodes live, 0 under-replicated ranges"),
    "LIV-5": (N, "needs FR-05"),
    "PERF-1": (P, f"measured NOT met: {E}browse/ runs 4–6 p95 1047 / 19261 / 8 ms"),
    "PERF-2": (P, f"measured NOT met: {E}steady/ p95 ≈ 85 s at 200 holds/s"),
    "PERF-3": (N, "needs FR-05"),
    "PERF-4": (F, f"{E}flash/ runs 3–5: 0.00 % technical errors"),
    "PERF-5": (N, "needs FR-11"),
    "SCL-1": (F, f"{E}scale/run1: 1 → 3 replicas under load, 0 errors"),
    "SCL-2": (P, f"measured NOT met: {E}contention/ ratio 4.29 / 3.82 / 2.14"),
    "SCL-3": (F, f"{E}add-node/run1: 4th node joined under load, 0 errors"),
    "SCL-4": (P, f"measured NOT met: {E}steady/ (8 events, PERF-2 not met)"),
    "AVL-1": (F, f"{E}node-kill/ runs 10–12 (see SUMMARY.md)"),
    "AVL-2": (P, f"measured NOT met: {E}two-down/ holds fail fast and safely, browsing fails too"),
    "AVL-3": (F, f"{E}replica-kill/, {E}restart-times/ (NGINX 6.8 s, broker 6.6 s)"),
    "AVL-4": (F, f"{E}rolling/run1: 100 % success"),
    "FT-1": (F, f"{E}node-kill/ 10–12, partition/run3, two-down/run3 (safe with f=2)"),
    "FT-2": (F, f"{E}node-kill/ 10–12: writes normal again within seconds"),
    "FT-3": (F, f"{T}: test_broken_commit_is_not_re_executed, test_connection_broken_before_commit_is_retried, test_client_retries_at_most_three_times…, test_statement_timeout…"),
    "FT-4": (F, f"{E}replica-kill/run1: holds 99.83 %, reads 99.92 %"),
    "FT-5": (N, "needs FR-05"),
    "FT-6": (F, f"{T}: outbox tests; {E}crash-publish/run1: crash after commit, 0 lost"),
    "FT-7": (N, "needs FR-10"),
    "SEC-1": (F, f"{T}: test_state_changing_requests_need_authentication, token tests"),
    "SEC-2": (P, "roles verified (test_roles_are_enforced); namespaces need FR-08"),
    "SEC-3": (N, "–"), "SEC-4": (N, "–"), "SEC-5": (N, "–"),
    "MNT-1": (F, f"{E}clean-start/run1: 13 containers healthy after 32 s"),
    "MNT-2": (F, f"{T}: test_configuration_comes_from_environment; application/contracts/CONFIG.md"),
    "MNT-3": (F, "application/database/migrations verified twice on v26.4.1; crdb-init applies each once"),
    "MNT-4": (P, "JSON logs + metrics; dashboards and breaker metric missing"),
    "MNT-5": (F, f"{T}: coverage seats 94 %, consumer 92 %, outbox 92 %; scripted race and failure experiments"),
}


def main():
    req = ROOT / "docs/requirements"
    p = req / "FUNCTIONAL_REQUIREMENTS.md"
    s = p.read_text(encoding="utf-8")
    for fid, (st, _) in FR.items():
        s = re.sub(rf"(### {fid} –[\s\S]*?\*\*Status:\*\* )[^·\n]+", lambda m: m.group(1) + st + " ", s, count=1)
    ff = sum(v[0] == F for v in FR.values())
    s = re.sub(r"\| Finished \| \d+ \|", f"| Finished | {ff} |", s)
    s = re.sub(r"\| Completion \| \*\*[^|]*\*\*", f"| Completion | **{100 * ff / 12:.0f} %**", s)
    p.write_text(s, encoding="utf-8", newline="\n")

    p = req / "NONFUNCTIONAL_REQUIREMENTS.md"
    lines = p.read_text(encoding="utf-8").split("\n")
    for i, line in enumerate(lines):
        m = re.match(r"\| ([A-Z]+-\d+) \|", line)
        if m and m.group(1) in NFR and line.count("|") >= 8:
            cells = line.rstrip().rstrip("|").rstrip().split(" | ")
            cells[-1] = NFR[m.group(1)][0]
            lines[i] = " | ".join(cells) + " |"
    s = "\n".join(lines)
    nf = sum(v[0] == F for v in NFR.values())
    s = re.sub(r"\| Finished \| \d+ \|", f"| Finished | {nf} |", s)
    s = re.sub(r"\| Completion \| \*\*[^|]*\*\*", f"| Completion | **{100 * nf / 41:.1f} %**", s)
    p.write_text(s, encoding="utf-8", newline="\n")

    p = req / "FEATURE_STATUS.md"
    s = p.read_text(encoding="utf-8")
    for fid, (st, ev) in FR.items():
        s = re.sub(rf"(\| {fid} \|[^|]*\|[^|]*\|) [^|]+ \| [^|\n]+ \|", lambda m: f"{m.group(1)} {st} | {ev} |", s, count=1)
    for nid, (st, _) in NFR.items():
        s = re.sub(rf"(\| {nid} \| [^|]+ \|) [^|]+ \|", lambda m: f"{m.group(1)} {st} |", s, count=1)
    s = re.sub(r"\| Functional \| 12 \|[^\n]*", f"| Functional | 12 | {ff} | {sum(v[0] == P for v in FR.values())} | {sum(v[0] == N for v in FR.values())} | {100 * ff / 12:.0f} % | 6 (50 %) | **{'Yes' if ff >= 6 else 'No'}** |", s)
    s = re.sub(r"\| Non-functional \| 41 \|[^\n]*", f"| Non-functional | 41 | {nf} | {sum(v[0] == P for v in NFR.values())} | {sum(v[0] == N for v in NFR.values())} | {100 * nf / 41:.1f} % | 21 (≥ 50 %) | **{'Yes' if nf >= 21 else 'No'}** |", s)
    s = re.sub(r"Last update: [^)]*\)", "Last update: 25 Nov 2026 – Phase 2 baseline, verified on the running system)", s)
    p.write_text(s, encoding="utf-8", newline="\n")

    out = ["# Requirement Status – Phase 2 baseline (verified)", "",
           f"Functional: **{ff} / 12 = {100 * ff / 12:.0f} %** (minimum 6 – {'met' if ff >= 6 else 'NOT met'}).  "
           f"Non-functional: **{nf} / 41 = {100 * nf / 41:.1f} %** (minimum 21 – {'met' if nf >= 21 else 'NOT met'}).", "",
           "*Finished* = implemented, executed and passing its acceptance criterion in every counted run. "
           "Measured-but-missed targets are *In progress* and listed in `BACKLOG.md`. Experiment verdicts: `evidence/experiments/SUMMARY.md`.", "",
           "| ID | Status | Evidence |", "|---|---|---|"]
    out += [f"| {k} | {v[0]} | {v[1]} |" for k, v in {**FR, **NFR}.items()]
    (ROOT / "phase-2/REQUIREMENT_STATUS.md").write_text("\n".join(out) + "\n", encoding="utf-8", newline="\n")
    print(f"FR {ff}/12, NFR {nf}/41")


if __name__ == "__main__":
    main()
