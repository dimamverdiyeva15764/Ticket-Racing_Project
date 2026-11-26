"""Consistency audit across orders_db and inventory_db (SAF-1).

    python -m tools.audit [--event EVENT_ID ...] [--out /evidence/audit.json]

Checks (for HOLDS that have not expired yet):
  DOUBLE_SALE        two live orders own the same seat                         -> must be 0
  ORDER_WITHOUT_SEAT a live HELD order whose seat is not held with its token    -> must be 0
  SEAT_WITHOUT_ORDER a held seat whose token is not a live order (e.g. a late reply after a
                     timeout – released at the latest when the hold expires)    -> reported
Exit code 1 if a "must be 0" check fails."""
from __future__ import annotations

import argparse
import asyncio
import json
import sys
from collections import defaultdict
from datetime import datetime, timezone

import psycopg

from tests.conftest import dsn


async def audit(events: list[str] | None = None) -> dict:
    flt = " AND event_id = ANY(%s)" if events else ""
    params = (events,) if events else ()
    async with await psycopg.AsyncConnection.connect(dsn("orders_db")) as oc, \
            await psycopg.AsyncConnection.connect(dsn("inventory_db")) as ic:
        cur = await oc.execute("SELECT order_id, event_id, section, seat_no FROM orders "
                               "WHERE status = 'HELD' AND expires_at > now() + INTERVAL '1 second'" + flt, params)
        orders = await cur.fetchall()
        cur = await ic.execute("SELECT event_id, section, seat_no, hold_token, status FROM seats "
                               "WHERE status IN ('HELD','PAYING','SOLD') AND (status <> 'HELD' OR hold_expires > now() + INTERVAL '1 second')" + flt, params)
        seats = await cur.fetchall()
        cur = await ic.execute("SELECT count(*), count(*) FILTER (WHERE status <> 'AVAILABLE') FROM seats" + (" WHERE true" + flt if events else ""), params)
        total_seats, taken = await cur.fetchone()

    by_seat = defaultdict(list)
    for oid, ev, sec, no in orders:
        by_seat[(ev, sec, no)].append(oid)
    seat_token = {(ev, sec, no): tok for ev, sec, no, tok, _ in seats}
    live_orders = {oid for oid, *_ in orders}
    double = {str(k): [str(x) for x in v] for k, v in by_seat.items() if len(v) > 1}
    order_without_seat = [str(oid) for oid, ev, sec, no in orders if seat_token.get((ev, sec, no)) != oid]
    seat_without_order = [str(k) for k, tok in seat_token.items() if tok not in live_orders]
    return {
        "checked_at": datetime.now(timezone.utc).isoformat(),
        "events": events or "all",
        "seats_total": total_seats, "seats_taken": taken,
        "live_held_orders": len(orders), "live_held_seats": len(seats),
        "DOUBLE_SALE": len(double), "ORDER_WITHOUT_SEAT": len(order_without_seat),
        "SEAT_WITHOUT_ORDER": len(seat_without_order),
        "examples": {"double": list(double.items())[:5], "order_without_seat": order_without_seat[:5],
                     "seat_without_order": seat_without_order[:5]},
        "ok": not double and not order_without_seat,
    }


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--event", action="append")
    p.add_argument("--out")
    a = p.parse_args()
    result = asyncio.run(audit(a.event))
    text = json.dumps(result, indent=2, default=str)
    print(text)
    if a.out:
        open(a.out, "w").write(text)
    sys.exit(0 if result["ok"] else 1)


if __name__ == "__main__":
    main()
