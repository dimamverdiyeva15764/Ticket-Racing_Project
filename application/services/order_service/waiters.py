"""Waiting for a Saga result inside an HTTP request (LIV-2).

POST /orders waits up to ORDER_WAIT_SECONDS for the order to leave PENDING. When this replica's
consumer processes the reply it wakes the waiting request at once; if the reply was processed by the
other replica, that replica broadcasts a hint on the tr.notify fanout exchange and every replica
wakes its waiters (see main.py). A re-read every 1 s is the safety net if a hint is lost."""
from __future__ import annotations

import asyncio
from collections import defaultdict
from contextlib import contextmanager

from trcommon.db import Database

ORDER_COLUMNS = ("order_id, username, status, event_id, section, seat_no, expires_at, reason, best_available, "
                 "amount_cents, payment_method, created_at, updated_at")


class Waiters:
    def __init__(self):
        self._events: dict[str, set[asyncio.Event]] = defaultdict(set)

    @contextmanager
    def register(self, order_id: str):
        event = asyncio.Event()
        self._events[order_id].add(event)
        try:
            yield event
        finally:
            self._events[order_id].discard(event)
            if not self._events[order_id]:
                self._events.pop(order_id, None)

    def notify(self, order_id: str) -> None:
        for event in self._events.get(order_id, ()):
            event.set()


async def read_order(db: Database, order_id) -> dict | None:
    async def q(conn):
        cur = await conn.execute(f"SELECT {ORDER_COLUMNS} FROM orders WHERE order_id = %s", (order_id,))
        return await cur.fetchone()
    row = await db.run_txn(q, op="read_order")
    return None if row is None else order_dict(row)


async def list_orders(db: Database, username: str, limit: int = 100) -> list[dict]:
    async def q(conn):
        cur = await conn.execute(
            f"SELECT {ORDER_COLUMNS} FROM orders WHERE username = %s ORDER BY created_at DESC LIMIT %s",
            (username, limit))
        return await cur.fetchall()
    return [order_dict(r) for r in await db.run_txn(q, op="list_orders")]


def order_dict(row) -> dict:
    return {
        "order_id": str(row[0]), "username": row[1], "status": row[2], "event_id": str(row[3]),
        "section": row[4], "seat_no": row[5], "expires_at": row[6].isoformat() if row[6] else None,
        "reason": row[7], "best_available": row[8], "amount_cents": row[9], "payment_method": row[10],
        "created_at": row[11].isoformat(), "updated_at": row[12].isoformat(),
    }


async def wait_for_order(db: Database, waiters: Waiters, order_id, *, until: set[str], timeout: float) -> dict | None:
    loop = asyncio.get_running_loop()
    deadline = loop.time() + timeout
    with waiters.register(str(order_id)) as event:
        while True:
            order = await read_order(db, order_id)
            remaining = deadline - loop.time()
            if order is None or order["status"] in until or remaining <= 0:
                return order
            event.clear()
            try:
                await asyncio.wait_for(event.wait(), timeout=min(1.0, remaining))
            except asyncio.TimeoutError:
                pass
