"""Hold sweeper (FR-06, LIV-1).

Every SWEEP_INTERVAL_S seconds: release HELD seats whose hold has expired and publish a HoldExpired
event (via the outbox) so the Saga can mark the order EXPIRED.

Correctness does NOT depend on the sweeper: the hold statement already treats an expired hold as
free. The sweeper keeps seat maps and order states accurate. Two replicas may sweep at the same time:
each UPDATE is conditional, so a seat is released and reported once."""
from __future__ import annotations

import asyncio
import logging
import uuid

from trcommon import outbox
from trcommon.db import Database
from trcommon.metrics import SWEEPER_RELEASED
from trcommon.outbox import OutboxRelay

log = logging.getLogger(__name__)


async def sweep_once(db: Database, relay: OutboxRelay | None = None, limit: int = 200) -> int:
    async def txn(conn):
        cur = await conn.execute(
            "SELECT event_id, section, seat_no, hold_token, hold_expires FROM seats "
            "WHERE status = 'HELD' AND hold_expires < now() ORDER BY hold_expires LIMIT %s", (limit,))
        released = 0
        for event_id, section, seat_no, token, expired_at in await cur.fetchall():
            upd = await conn.execute(
                "UPDATE seats SET status = 'AVAILABLE', hold_token = NULL, holder = NULL, hold_expires = NULL, updated_at = now() "
                "WHERE event_id = %s AND section = %s AND seat_no = %s AND hold_token = %s "
                "AND status = 'HELD' AND hold_expires < now() RETURNING seat_no",
                (event_id, section, seat_no, token))
            if await upd.fetchone():
                released += 1
                await outbox.enqueue(
                    conn, message_id=f"inventory:{uuid.uuid4()}", exchange="tr.events",
                    routing_key="inventory.hold_expired", msg_type="HoldExpired",
                    body={"order_id": str(token), "event_id": str(event_id), "section": section,
                          "seat_no": seat_no, "expired_at": expired_at.isoformat()},
                    correlation_id=str(token))
        return released

    released = await db.run_txn(txn, op="sweep")
    if released:
        SWEEPER_RELEASED.inc(released)
        log.info("expired holds released", extra={"count": released})
        if relay:
            relay.wake()
    return released


async def run_sweeper(db: Database, relay: OutboxRelay, interval_s: float) -> None:
    while True:
        await asyncio.sleep(interval_s)
        try:
            await sweep_once(db, relay)
        except Exception as exc:
            log.warning("sweep failed – will retry", extra={"error": str(exc)})
