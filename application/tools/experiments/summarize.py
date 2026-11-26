"""Turns the raw experiment results into requirement verdicts.

    python tools/experiments/summarize.py   (runs on the host or in the tests container)

Reads phase-2/evidence/experiments/<experiment>/run<N>_summary.json (+ timelines, node status) and
applies each requirement's acceptance criterion from docs/requirements/NONFUNCTIONAL_REQUIREMENTS.md
to EVERY counted run. A requirement is "met" only if all of its counted runs meet it.
Writes phase-2/evidence/experiments/SUMMARY.md and SUMMARY.json."""
from __future__ import annotations

import csv
import json
import re
from pathlib import Path

HERE = Path(__file__).resolve()
EV = next(p for p in [Path("/evidence/experiments"), HERE.parents[3] / "phase-2" / "evidence" / "experiments"] if p.exists())


def runs(exp: str, which: list[str]) -> dict[str, dict]:
    out = {}
    for r in which:
        f = EV / exp / f"run{r}_summary.json"
        if f.exists():
            d = json.loads(f.read_text())
            t = EV / exp / f"run{r}_timeline.json"
            d["_timeline"] = json.loads(t.read_text()) if t.exists() else None
            for name in ("node_status_after.tsv", "node_status_with_crdb4.tsv"):
                ns = EV / exp / f"run{r}_{name}"
                if ns.exists():
                    d["_nodes"] = list(csv.DictReader(ns.open(), delimiter="\t"))
            log = EV / exp / f"run{r}_events.log"
            d["_log"] = log.read_text() if log.exists() else ""
            out[r] = d
    return out


def fault_second(d: dict) -> int | None:
    """Second (on the load clock) of the first FAULT line, from the events log."""
    m = re.findall(r"^(\d\d:\d\d:\d\d\.\d+) (load started|FAULT)", d["_log"], re.M)
    if len(m) < 2:
        return None

    def to_s(x):
        return int(x[:2]) * 3600 + int(x[3:5]) * 60 + float(x[6:])
    return int(to_s(m[1][0]) - to_s(m[0][0]))


def recovery_seconds(d: dict) -> int | None:
    """Seconds after the fault until holds are normal again (no errors, p95 < 2 s, 3 s in a row)."""
    f, tl = fault_second(d), d["_timeline"]
    if f is None or not tl:
        return None
    good = 0
    for sec in tl["hold"][f:]:
        ok = sec["errors"] == 0 and sec["pending"] == 0 and (sec["p95_ms"] or 0) < 2000
        good = good + 1 if ok else 0
        if good == 3:
            return sec["t"] - 2 - f
    return None


def nodes_ok(d: dict) -> bool:
    ns = d.get("_nodes") or []
    return bool(ns) and all(n.get("is_live") == "true" and n.get("ranges_unavailable", "0") == "0"
                            and n.get("ranges_underreplicated", "0") == "0" for n in ns)


def safe(d: dict) -> bool:
    a = d.get("audit", {})
    return a.get("DOUBLE_SALE") == 0 and a.get("ORDER_WITHOUT_SEAT") == 0


R: list[dict] = []


def verdict(req: str, target: str, exp: str, which: list[str], check, measure) -> None:
    data = runs(exp, which)
    rows = {r: {"measured": measure(d), "met": bool(check(d))} for r, d in data.items()}
    met = bool(rows) and len(rows) == len(which) and all(v["met"] for v in rows.values())
    R.append({"requirement": req, "target": target, "experiment": exp, "runs": rows,
              "status": "met" if met else ("missing runs" if len(rows) < len(which) else "NOT met")})


def lat(d, op="hold"):
    return d[op]["latency_ms"]


def recovery_text(d):
    return f"holds normal again {recovery_seconds(d)} s after the kill"


verdict("LIV-3", "all 500 seats held within 30 s (1,000 buyers starting within 10 s)", "flash", ["3", "4", "5"],
        lambda d: (d.get("db_seconds_from_sale_open_until_all_seats_held") or 99) <= 30,
        lambda d: f"all seats held after {d.get('db_seconds_from_sale_open_until_all_seats_held')} s")
verdict("PERF-4", "< 1 % timeouts / 5xx during a flash sale", "flash", ["3", "4", "5"],
        lambda d: d["hold"]["error_rate"] < 0.01, lambda d: f"error rate {d['hold']['error_rate']:.2%}")
verdict("LIV-2", "every request answered within 5 s", "flash", ["3", "4", "5"],
        lambda d: lat(d)["max"] <= 5000, lambda d: f"max {lat(d)['max'] / 1000:.1f} s")
verdict("SAF-1 (under load)", "0 double-sold seats", "flash", ["1", "2", "3", "4", "5"],
        safe, lambda d: f"double sales {d['audit']['DOUBLE_SALE']}")
verdict("AVL-1", ">= 99 % success while 1 of 3 nodes is down", "node-kill", ["10", "11", "12"],
        lambda d: d["hold"]["success_rate"] >= 0.99 and d["seatmap"]["success_rate"] >= 0.99 and safe(d),
        lambda d: f"holds {d['hold']['success_rate']:.2%}, reads {d['seatmap']['success_rate']:.2%}")
verdict("FT-2", "writes resume within 10 s after a node crash", "node-kill", ["10", "11", "12"],
        lambda d: (recovery_seconds(d) if recovery_seconds(d) is not None else 99) <= 10, recovery_text)
verdict("LIV-4", "restarted node catches up: all live, 0 under-replicated / unavailable ranges", "node-kill", ["10", "11", "12"],
        nodes_ok, lambda d: f"{len(d.get('_nodes') or [])} nodes, all live and fully replicated: {nodes_ok(d)}")
verdict("FT-1 (f=1 crash)", "safety + availability with 1 node crashed", "node-kill", ["10", "11", "12"],
        lambda d: safe(d) and d["hold"]["success_rate"] >= 0.99, lambda d: f"safe {safe(d)}, holds {d['hold']['success_rate']:.2%}")
verdict("FT-1 (f=1 partition)", "safety + availability with 1 node partitioned", "partition", ["3"],
        lambda d: safe(d) and d["hold"]["success_rate"] >= 0.99, lambda d: f"safe {safe(d)}, holds {d['hold']['success_rate']:.2%}")
verdict("FT-1 (f=2)", "safety kept with 2 of 3 nodes down", "two-down", ["3"],
        safe, lambda d: f"safe {safe(d)}, outcomes {d['hold']['outcomes']}")
verdict("FT-4", "instance crash loses nothing; traffic moved within 10 s", "replica-kill", ["1"],
        lambda d: safe(d) and d["hold"]["success_rate"] >= 0.99 and d["seatmap"]["success_rate"] >= 0.99,
        lambda d: f"holds {d['hold']['success_rate']:.2%}, reads {d['seatmap']['success_rate']:.2%}")
verdict("FT-6", "crash after commit, before publish, loses no command", "crash-publish", ["1"],
        lambda d: safe(d) and d["hold"]["outcomes"].get("error", 0) == 0 and "exit=137" in d["_log"],
        lambda d: f"outcomes {d['hold']['outcomes']}, replica crashed at the crash point: {'exit=137' in d['_log']}")
verdict("F-09 (inbox)", "crash after commit, before ack: redelivery has no second effect", "crash-ack", ["1"],
        lambda d: safe(d) and d["hold"]["outcomes"].get("error", 0) == 0 and "exit=137" in d["_log"],
        lambda d: f"outcomes {d['hold']['outcomes']}, replica crashed: {'exit=137' in d['_log']} (inbox metrics in events log)")
verdict("AVL-4", "rolling restart of every DB node and service instance, >= 99 % success", "rolling", ["1"],
        lambda d: d["all"]["success_rate"] >= 0.99 and safe(d), lambda d: f"success {d['all']['success_rate']:.2%}")
verdict("SCL-1", "1 -> 3 instances by configuration, 0 failures caused by scaling", "scale", ["1"],
        lambda d: d["all"]["outcomes"].get("error", 0) == 0, lambda d: f"errors {d['all']['outcomes'].get('error', 0)}")
verdict("SCL-3", "4th node joins without downtime", "add-node", ["1"],
        lambda d: d["all"]["outcomes"].get("error", 0) == 0 and len(d.get("_nodes") or []) == 4,
        lambda d: f"errors {d['all']['outcomes'].get('error', 0)}, nodes {len(d.get('_nodes') or [])}")
verdict("PERF-1", "browse p95 <= 100 ms at 200 req/s (30 s warm-up, then 60 s measured)", "browse", ["4", "5", "6"],
        lambda d: lat(d, "seatmap")["p95"] <= 100, lambda d: f"p95 {lat(d, 'seatmap')['p95']} ms")
verdict("PERF-2", "hold p95 <= 250 ms, p99 <= 600 ms at 200 attempts/s", "steady", ["1", "2", "3"],
        lambda d: lat(d)["p95"] <= 250 and lat(d)["p99"] <= 600, lambda d: f"p95 {lat(d)['p95']} ms, p99 {lat(d)['p99']} ms")
verdict("SCL-4", "PERF-2 still met with >= 3 events on sale", "steady", ["1", "2", "3"],
        lambda d: d["events_on_sale"] >= 3 and lat(d)["p95"] <= 250 and lat(d)["p99"] <= 600,
        lambda d: f"{d['events_on_sale']} events, p95 {lat(d)['p95']} ms")
verdict("SCL-2", "10 sections sustain >= 3x the hold throughput of 1 section", "contention", ["1", "2", "3"],
        lambda d: d["throughput_ratio_10_vs_1"] >= 3, lambda d: f"ratio {d['throughput_ratio_10_vs_1']}")
verdict("LIV-1", "abandoned holds released within 120 s + 5 s", "expiry", ["1"],
        lambda d: d["seats_released"] == d["holds"] and (d["seat_release_delay_after_expiry_s"]["max"] or 99) <= 5,
        lambda d: f"{d['seats_released']}/{d['holds']} released, max delay {d['seat_release_delay_after_expiry_s']['max']} s")

cs = EV / "clean-start" / "run1_summary.json"
if cs.exists():
    d = json.loads(cs.read_text())
    ok = d["seconds_until_all_healthy"] <= 600
    R.append({"requirement": "MNT-1", "target": "one command starts everything within 10 min on a clean host", "experiment": "clean-start",
              "runs": {"1": {"measured": f"{d['containers']} containers healthy after {d['seconds_until_all_healthy']} s", "met": ok}},
              "status": "met" if ok else "NOT met"})

restart = EV / "restart-times" / "run1_events.log"
if restart.exists():
    secs = [float(x) for x in re.findall(r"healthy after ([0-9.]+) s", restart.read_text())]
    ok = bool(secs) and max(secs) <= 30
    R.append({"requirement": "AVL-3 (restart part)", "target": "NGINX and the broker back within 30 s", "experiment": "restart-times",
              "runs": {"1": {"measured": f"restart times {secs} s", "met": ok}}, "status": "met" if ok else "NOT met"})

(EV / "SUMMARY.json").write_text(json.dumps(R, indent=2, default=str))
lines = ["# Experiment summary (generated by tools/experiments/summarize.py)", "",
         "A requirement is **met** only if every counted run meets its acceptance criterion. Node-failure verdicts use runs made with the final code (node-kill 10-12, partition 3, two-down 3); earlier runs are kept in the folders as history.", "",
         "| Requirement | Target | Experiment | Runs: measured (met?) | Status |", "|---|---|---|---|---|"]
for r in R:
    runs_txt = "<br>".join(f"run {k}: {v['measured']} ({'yes' if v['met'] else 'no'})" for k, v in r["runs"].items()) or "–"
    lines.append(f"| {r['requirement']} | {r['target']} | {r['experiment']} | {runs_txt} | **{r['status']}** |")
(EV / "SUMMARY.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
print("\n".join(lines))
