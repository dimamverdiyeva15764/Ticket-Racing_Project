"""Transactional Outbox (AD-04, FT-6, bonus B1).

1. enqueue() is called INSIDE the business transaction: the message is a row in the service's own
   `outbox` table, so it is committed together with the business change – or not at all.
2. OutboxRelay runs in the background. It claims unpublished rows (a short lease, so two replicas
   rarely take the same row), publishes them with publisher confirms, and only then marks them
   published. A crash between publish and mark causes a duplicate, which the receiver's inbox absorbs.

Latency: after a commit that wrote outbox rows the service calls relay.wake(), so messages normally
leave within milliseconds; the poll (OUTBOX_POLL_MS) is a safety net for rows left by a crash.
"""
from __future__ import annotations

import asyncio
import json
import logging

from psycopg.types.json import Jsonb

from .amqp import Amqp
from .crash import crash_point
from .db import Database
from .metrics import OUTBOX_BACKLOG, OUTBOX_PUBLISH_ERRORS, OUTBOX_PUBLISHED

log = logging.getLogger(__name__)


async def enqueue(conn, *, message_id: str, exchange: str, routing_key: str, msg_type: str, body: dict,
                  correlation_id: str | None = None, headers: dict | None = None) -> None:
    await conn.execute(
        "INSERT INTO outbox (message_id, exchange, routing_key, msg_type, correlation_id, body, headers) "
        "VALUES (%s, %s, %s, %s, %s, %s, %s) ON CONFLICT (message_id) DO NOTHING",
        (message_id, exchange, routing_key, msg_type, correlation_id, Jsonb(body), Jsonb(headers or {})),
    )


_CLAIM_SQL = """
UPDATE outbox
   SET claimed_until = now() + INTERVAL '10 seconds', publish_attempts = publish_attempts + 1
 WHERE id IN (SELECT id FROM outbox
               WHERE published_at IS NULL AND (claimed_until IS NULL OR claimed_until < now())
               ORDER BY created_at LIMIT %s)
RETURNING id, message_id, exchange, routing_key, msg_type, correlation_id, body, headers, created_at
"""


class OutboxRelay:
    def __init__(self, db: Database, amqp: Amqp, *, poll_ms: int, batch: int = 100):
        self.db = db
        self.amqp = amqp
        self.poll_s = poll_ms / 1000
        self.batch = batch
        self._wake = asyncio.Event()
        self._stopping = False

    def wake(self) -> None:
        self._wake.set()

    def stop(self) -> None:
        self._stopping = True
        self._wake.set()

    async def run(self) -> None:
        ticks = 0
        while not self._stopping:
            try:
                await asyncio.wait_for(self._wake.wait(), timeout=self.poll_s)
            except asyncio.TimeoutError:
                pass
            self._wake.clear()
            try:
                await self.drain()
                ticks += 1
                if ticks % 10 == 0:
                    await self._sample_backlog()
            except Exception:
                log.exception("outbox relay iteration failed")
                await asyncio.sleep(1)

    async def drain(self) -> int:
        total = 0
        while not self._stopping:
            rows = await self.db.run_txn(lambda c: self._claim(c), op="outbox_claim")
            if not rows:
                return total
            published = []

            async def publish(row):
                await self.amqp.publish(
                    row[2], row[3], json.dumps(row[6]).encode(),
                    message_id=row[1], msg_type=row[4], correlation_id=row[5], headers=row[7],
                )
                published.append(row[0])
                OUTBOX_PUBLISHED.inc()

            crash_point("after_commit_before_publish")
            # Publish the batch concurrently; every publish still waits for its own broker confirm,
            # and only confirmed rows are marked as published.
            results = await asyncio.gather(*(publish(r) for r in rows), return_exceptions=True)
            errors = [r for r in results if isinstance(r, Exception)]
            try:
                if errors:
                    OUTBOX_PUBLISH_ERRORS.inc(len(errors))
                    log.warning("publish failed – rows stay in the outbox", extra={"error": str(errors[0]), "failed": len(errors)})
                    await asyncio.sleep(1)
            finally:
                if published:
                    await self.db.run_txn(lambda c: self._mark(c, published), op="outbox_mark")
            total += len(published)
            if len(published) < len(rows):
                return total

    async def _claim(self, conn):
        cur = await conn.execute(_CLAIM_SQL, (self.batch,))
        rows = await cur.fetchall()
        return sorted(rows, key=lambda r: r[8])

    @staticmethod
    async def _mark(conn, ids):
        await conn.execute("UPDATE outbox SET published_at = now() WHERE id = ANY(%s)", (ids,))

    async def _sample_backlog(self) -> None:
        async def q(conn):
            cur = await conn.execute("SELECT count(*) FROM outbox WHERE published_at IS NULL")
            return (await cur.fetchone())[0]
        OUTBOX_BACKLOG.set(await self.db.run_txn(q, op="outbox_backlog"))
