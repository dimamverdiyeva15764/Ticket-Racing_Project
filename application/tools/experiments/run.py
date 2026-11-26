"""Experiment runner – every result in phase-2/evidence/experiments/ comes from these commands.

  docker compose --profile tools run --rm tests python -m tools.experiments.run <experiment> [--run N] [options]

  flash       1,000 buyers start at the same moment for 500 seats (10 sections x 50)  LIV-3, PERF-4, SAF-1, LIV-2
  steady      open-loop hold attempts at a fixed rate over several events             PERF-2, SCL-4
  browse      open-loop seat-map reads at a fixed rate                                PERF-1
  contention  closed-loop hold+release on 1 section vs 10 sections                    SCL-2
  expiry      abandoned holds: measure when seats become free and orders EXPIRED      LIV-1
  timeline    mixed hold + browse load with a per-second timeline (used by fault scripts)
"""
from __future__ import annotations

import argparse
import asyncio
import json
import random
import time
from datetime import datetime, timezone
from pathlib import Path

from tools.audit import audit
from tools.loadkit import Recorder, client, ensure_users, hold, open_loop, publish_events

OUT = Path("/evidence/experiments")


def save(name: str, run: int, rec: Recorder, summary: dict) -> None:
    folder = OUT / name
    folder.mkdir(parents=True, exist_ok=True)
    rec.write_csv(folder / f"run{run}_requests.csv")
    summary = {"experiment": name, "run": run, "finished_at": datetime.now(timezone.utc).isoformat(), **summary}
    (folder / f"run{run}_summary.json").write_text(json.dumps(summary, indent=2, default=str))
    print(json.dumps(summary, indent=2, default=str))


async def organizer(c):
    return (await ensure_users(c, "lg_org", 1, role="organizer"))[0][1]


# ---------------------------------------------------------------------------------------- flash
async def flash(a) -> None:
    async with client(timeout=30) as c:
        buyers = await ensure_users(c, "lg_buyer", a.buyers)
        events = await publish_events(c, await organizer(c), 1, a.sections, a.seats, f"Flash run {a.run}")
        event_id, sections = events[0]
        rec = Recorder()
        held_at: list[float] = []
        sale_opened = datetime.now(timezone.utc)

        async def buyer(i):
            # Phase 1 reference workload: "1,000 virtual buyers starting within 10 s" -> spread=10.
            # spread=0 is the harsher instant burst (everyone in the same millisecond).
            await asyncio.sleep(a.spread * i / a.buyers)
            r = await rec.timed("hold", hold(c, buyers[i][1], event_id, random.choice(sections)))
            if r is not None and r.status_code == 200:
                held_at.append(time.perf_counter() - rec.t0)
        await asyncio.gather(*(buyer(i) for i in range(a.buyers)))
        result = await audit([event_id])
        last_seat_taken = await _last_seat_update(event_id)
    capacity = a.sections * a.seats
    save("flash", a.run, rec, {
        "buyers": a.buyers, "start_spread_s": a.spread, "seats": capacity, "event_id": event_id,
        "holds_ok": len(held_at), "all_seats_held": len(held_at) == capacity,
        "seconds_until_last_seat_held": round(max(held_at), 3) if held_at else None,
        "db_seconds_from_sale_open_until_all_seats_held": round((last_seat_taken - sale_opened).total_seconds(), 3)
            if result["seats_taken"] == capacity else None,
        "hold": rec.summary("hold"), "audit": result})


# ---------------------------------------------------------------------------------------- steady
async def steady(a) -> None:
    async with client() as c:
        buyers = await ensure_users(c, "lg_buyer", a.buyers)
        events = await publish_events(c, await organizer(c), a.events, a.sections, a.seats, f"Steady run {a.run}")
        targets = [(e, s) for e, secs in events for s in secs]          # round-robin over all sections
        rec = Recorder()

        async def one(i):
            e, s = targets[i % len(targets)]
            await rec.timed("hold", hold(c, buyers[i % len(buyers)][1], e, s))
        await open_loop(a.rate, a.duration, one)
        result = await audit([e for e, _ in events])
    save("steady", a.run, rec, {"rate_per_s": a.rate, "duration_s": a.duration, "events_on_sale": a.events,
                                "sections": len(targets), "seats": len(targets) * a.seats,
                                "hold": rec.summary("hold"), "audit": result})


# ---------------------------------------------------------------------------------------- browse
async def browse(a) -> None:
    async with client() as c:
        events = await publish_events(c, await organizer(c), 1, a.sections, a.seats, f"Browse run {a.run}")
        event_id, sections = events[0]
        # Procedure (PHASE_2_PLAN section 5): warm-up first (same load, NOT measured), then measure.
        async def warm(i):
            try:
                await c.get(f"/events/{event_id}/seats", params={"section": sections[i % len(sections)]})
            except Exception:
                pass
        await open_loop(a.rate, a.warmup, warm)
        rec = Recorder()

        async def one(i):
            await rec.timed("seatmap", c.get(f"/events/{event_id}/seats", params={"section": sections[i % len(sections)]}))
        await open_loop(a.rate, a.duration, one)
    save("browse", a.run, rec, {"rate_per_s": a.rate, "warmup_s": a.warmup, "duration_s": a.duration,
                                "seatmap": rec.summary("seatmap")})


# ---------------------------------------------------------------------------------------- contention
async def contention(a) -> None:
    async with client() as c:
        buyers = await ensure_users(c, "lg_buyer", a.workers)
        org = await organizer(c)
        results = {}
        for label, n_sections in (("1_section", 1), ("10_sections", 10)):
            events = await publish_events(c, org, 1, n_sections, 50, f"Contention {label} run {a.run}")
            event_id, sections = events[0]
            rec = Recorder()
            stop = time.perf_counter() + a.duration
            holds_ok = 0

            async def worker(w):
                nonlocal holds_ok
                token = buyers[w][1]
                while time.perf_counter() < stop:
                    r = await rec.timed("hold", hold(c, token, event_id, sections[w % len(sections)]))
                    if r is not None and r.status_code == 200:
                        holds_ok += 1
                        oid = r.json()["order_id"]
                        await rec.timed("release", c.delete(f"/orders/{oid}", headers={
                            "Authorization": f"Bearer {token}", "Idempotency-Key": oid}))
            await asyncio.gather(*(worker(w) for w in range(a.workers)))
            results[label] = {"sections": n_sections, "successful_holds": holds_ok,
                              "holds_per_s": round(holds_ok / a.duration, 2),
                              "hold": rec.summary("hold"), "release": rec.summary("release")}
            rec.write_csv(OUT / "contention" / f"run{a.run}_{label}_requests.csv")
        ratio = results["10_sections"]["holds_per_s"] / max(results["1_section"]["holds_per_s"], 1e-9)
    save("contention", a.run, Recorder(), {"workers": a.workers, "duration_s": a.duration,
                                           "throughput_ratio_10_vs_1": round(ratio, 2), "results": results})


# ---------------------------------------------------------------------------------------- expiry
async def expiry(a) -> None:
    async with client() as c:
        buyers = await ensure_users(c, "lg_buyer", a.holds)
        events = await publish_events(c, await organizer(c), 1, 1, a.holds, f"Expiry run {a.run}")
        event_id, sections = events[0]
        orders = []
        for i in range(a.holds):
            r = await hold(c, buyers[i][1], event_id, sections[0], seat_no=i + 1)
            assert r.status_code == 200, r.text
            orders.append((buyers[i][1], r.json()))
        expires = {o["seat_no"]: datetime.fromisoformat(o["expires_at"]) for _, o in orders}
        seat_free_at: dict[int, datetime] = {}
        order_expired_at: dict[str, datetime] = {}
        deadline = time.time() + a.hold_seconds + 60
        while time.time() < deadline and (len(seat_free_at) < a.holds or len(order_expired_at) < a.holds):
            now = datetime.now(timezone.utc)
            seatmap = (await c.get(f"/events/{event_id}/seats", params={"section": sections[0]})).json()
            # The seat map shows an expired hold as AVAILABLE at once, so read the raw state instead:
            raw = await _raw_seat_states(event_id)
            for n, status in raw.items():
                if status == "AVAILABLE" and n not in seat_free_at:
                    seat_free_at[n] = now
            for token, o in orders:
                if o["order_id"] not in order_expired_at:
                    r = await c.get(f"/orders/{o['order_id']}", headers={"Authorization": f"Bearer {token}"})
                    if r.json()["status"] == "EXPIRED":
                        order_expired_at[o["order_id"]] = now
            await asyncio.sleep(1)
    seat_delays = [(seat_free_at[n] - expires[n]).total_seconds() for n in seat_free_at]
    order_delays = [(order_expired_at[o["order_id"]] - expires[o["seat_no"]]).total_seconds()
                    for _, o in orders if o["order_id"] in order_expired_at]
    save("expiry", a.run, Recorder(), {
        "holds": a.holds, "hold_seconds": a.hold_seconds, "sweep_interval_s": 5, "poll_interval_s": 1,
        "seats_released": len(seat_free_at), "orders_expired": len(order_expired_at),
        "seat_release_delay_after_expiry_s": {"min": min(seat_delays, default=None), "max": max(seat_delays, default=None)},
        "order_expired_delay_after_expiry_s": {"min": min(order_delays, default=None), "max": max(order_delays, default=None)},
        "seat_map_hides_expired_holds_immediately": seatmap["seats"][0]["status"] == "AVAILABLE"})


async def _last_seat_update(event_id: str) -> datetime:
    """Time (database clock) at which the last seat of the event changed state = all seats held."""
    import psycopg
    from tests.conftest import dsn
    async with await psycopg.AsyncConnection.connect(dsn("inventory_db")) as conn:
        cur = await conn.execute("SELECT max(updated_at) FROM seats WHERE event_id = %s AND status <> 'AVAILABLE'", (event_id,))
        return (await cur.fetchone())[0]


async def _raw_seat_states(event_id: str) -> dict[int, str]:
    import psycopg
    from tests.conftest import dsn
    async with await psycopg.AsyncConnection.connect(dsn("inventory_db")) as conn:
        cur = await conn.execute("SELECT seat_no, status FROM seats WHERE event_id = %s", (event_id,))
        return {n: s for n, s in await cur.fetchall()}


# ---------------------------------------------------------------------------------------- timeline
async def timeline(a) -> None:
    async with client(timeout=10) as c:
        buyers = await ensure_users(c, "lg_buyer", a.buyers)
        need = int(a.hold_rate * a.duration) + 100
        n_events = max(1, -(-need // (10 * 50)))
        events = await publish_events(c, await organizer(c), n_events, 10, 50, f"{a.name} run {a.run}")
        targets = [(e, s) for e, secs in events for s in secs]
        rec = Recorder()
        print(f"READY {datetime.now(timezone.utc).isoformat()}", flush=True)

        async def holds(i):
            e, s = targets[i % len(targets)]
            await rec.timed("hold", hold(c, buyers[i % len(buyers)][1], e, s))

        async def reads(i):
            e, s = targets[(i * 7) % len(targets)]
            await rec.timed("seatmap", c.get(f"/events/{e}/seats", params={"section": s}))
        await asyncio.gather(open_loop(a.hold_rate, a.duration, holds), open_loop(a.browse_rate, a.duration, reads))
        result = await audit([e for e, _ in events])
    folder = OUT / a.name
    folder.mkdir(parents=True, exist_ok=True)
    (folder / f"run{a.run}_timeline.json").write_text(json.dumps(
        {"hold": rec.timeline("hold"), "seatmap": rec.timeline("seatmap")}, indent=1))
    save(a.name, a.run, rec, {"hold_rate": a.hold_rate, "browse_rate": a.browse_rate, "duration_s": a.duration,
                              "hold": rec.summary("hold"), "seatmap": rec.summary("seatmap"),
                              "all": rec.summary(), "audit": result})


def main() -> None:
    p = argparse.ArgumentParser()
    sub = p.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("flash"); s.add_argument("--buyers", type=int, default=1000); s.add_argument("--spread", type=float, default=10); s.add_argument("--sections", type=int, default=10); s.add_argument("--seats", type=int, default=50)
    s = sub.add_parser("steady"); s.add_argument("--rate", type=float, default=200); s.add_argument("--duration", type=float, default=20); s.add_argument("--events", type=int, default=8); s.add_argument("--sections", type=int, default=10); s.add_argument("--seats", type=int, default=50); s.add_argument("--buyers", type=int, default=1000)
    s = sub.add_parser("browse"); s.add_argument("--rate", type=float, default=200); s.add_argument("--warmup", type=float, default=30); s.add_argument("--duration", type=float, default=60); s.add_argument("--sections", type=int, default=10); s.add_argument("--seats", type=int, default=50)
    s = sub.add_parser("contention"); s.add_argument("--workers", type=int, default=40); s.add_argument("--duration", type=float, default=20)
    s = sub.add_parser("expiry"); s.add_argument("--holds", type=int, default=20); s.add_argument("--hold-seconds", type=int, default=120)
    s = sub.add_parser("timeline"); s.add_argument("--name", required=True); s.add_argument("--hold-rate", type=float, default=50); s.add_argument("--browse-rate", type=float, default=50); s.add_argument("--duration", type=float, default=90); s.add_argument("--buyers", type=int, default=1000)
    for sp in sub.choices.values():
        sp.add_argument("--run", type=int, default=1)
    a = p.parse_args()
    asyncio.run({"flash": flash, "steady": steady, "browse": browse, "contention": contention,
                 "expiry": expiry, "timeline": timeline}[a.cmd](a))


if __name__ == "__main__":
    main()
