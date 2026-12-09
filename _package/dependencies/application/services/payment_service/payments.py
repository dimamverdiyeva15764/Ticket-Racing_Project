"""Payment step of the purchase Saga (FR-05, docs/design/SAGA.md §4 S3 and §9).

AuthorisePayment and VoidPayment arrive on payment.commands. The provider call is an external side
effect, so it is NEVER made inside a database transaction (a transaction retry could repeat it, a
rollback could forget it). Instead, as the design prescribes:

  T1 (consumer transaction: inbox + this handler)
       record the payment as PENDING (payment key = order_id); if a final result is already stored,
       answer it straight away (repeated command -> same answer, no second provider call).
  provider call (after T1 committed, outside any transaction, idempotent by payment key)
  T2 (own transaction)
       store the result with a conditional UPDATE and write the reply to the outbox.

If the service crashes between T1 and T2, no reply is sent; the orchestrator's recovery loop resends
the command (new message_id, same payment key) and the provider returns the first result again.
A void is final at the provider, so a late authorisation after a void can never succeed.
"""
from __future__ import annotations

import asyncio
import logging
import os

from trcommon import outbox
from trcommon.consumer import PermanentError
from trcommon.db import Database
from trcommon.outbox import OutboxRelay

from .provider import PaymentProvider

log = logging.getLogger(__name__)

REPLY_FOR_STATUS = {"AUTHORISED": "PaymentAuthorised", "DECLINED": "PaymentDeclined", "VOIDED": "PaymentDeclined"}


class PaymentHandler:
    def __init__(self, db: Database, relay: OutboxRelay, provider: PaymentProvider):
        self.db = db
        self.relay = relay
        self.provider = provider
        self._tasks: set[asyncio.Task] = set()
        # The command is acked after T1, so broker prefetch no longer bounds provider calls: bound them here.
        self._slots = asyncio.Semaphore(int(os.environ.get("PAYMENT_MAX_CONCURRENCY", "32")))
        self._closing = False

    # ------------------------------------------------------------------ T1: inside the consumer transaction
    async def handle_command(self, conn, msg_type: str, body: dict, message):
        try:
            key, order_id = body["payment_key"], body["order_id"]
        except KeyError as exc:
            raise PermanentError(f"missing field {exc}") from exc
        ctx = {"body": {k: body.get(k) for k in ("saga_id", "step", "attempt", "order_id")},
               "reply_id": f"{message.message_id}:reply",
               "request_id": (message.headers or {}).get("x-request-id")}

        if msg_type not in ("AuthorisePayment", "VoidPayment"):
            await self._reply(conn, ctx, "CommandRejected", {"reason": f"UNKNOWN_COMMAND:{msg_type}"})
            return None
        amount = body.get("amount_cents")
        if msg_type == "AuthorisePayment" and (not isinstance(amount, int) or amount < 0):
            await self._reply(conn, ctx, "CommandRejected", {"reason": "INVALID_AMOUNT"})
            return None

        await conn.execute(
            "INSERT INTO payments (payment_key, order_id, amount_cents, status, username, payment_method) "
            "VALUES (%s, %s, %s, 'PENDING', %s, %s) ON CONFLICT (payment_key) DO NOTHING",
            (key, order_id, amount or 0, body.get("username"), body.get("payment_method")))
        cur = await conn.execute("SELECT status FROM payments WHERE payment_key = %s", (key,))
        status = (await cur.fetchone())[0]

        if msg_type == "AuthorisePayment":
            if status in REPLY_FOR_STATUS:                  # already decided: same answer again
                await self._reply(conn, ctx, REPLY_FOR_STATUS[status], {"payment_key": key, "status": status})
                return None
            return lambda: self._spawn(self._authorise(key, amount, body.get("payment_method"), ctx))
        if status == "VOIDED":
            await self._reply(conn, ctx, "PaymentVoided", {"payment_key": key, "status": status})
            return None
        return lambda: self._spawn(self._void(key, ctx))

    # ------------------------------------------------------------------ provider call + T2
    async def _authorise(self, key: str, amount: int, method: str | None, ctx: dict) -> None:
        result, error = await self.provider.authorise(key, amount, method)

        async def t2(conn):
            if result is None:
                await conn.execute(
                    "UPDATE payments SET status = 'UNKNOWN', last_error = %s, updated_at = now() "
                    "WHERE payment_key = %s AND status = 'PENDING'", (error, key))
            else:
                await conn.execute(
                    "UPDATE payments SET status = %s, last_error = NULL, updated_at = now() "
                    "WHERE payment_key = %s AND status IN ('PENDING', 'UNKNOWN')", (result, key))
            cur = await conn.execute("SELECT status FROM payments WHERE payment_key = %s", (key,))
            status = (await cur.fetchone())[0]
            if status in REPLY_FOR_STATUS:
                await self._reply(conn, ctx, REPLY_FOR_STATUS[status], {"payment_key": key, "status": status})
            else:
                await self._reply(conn, ctx, "PaymentUnknown", {"payment_key": key, "status": status, "reason": error})
            return status

        status = await self.db.run_txn(t2, op="payment_result")
        log.info("payment authorisation finished", extra={"payment_key": key, "status": status, "error": error})
        self.relay.wake()

    async def _void(self, key: str, ctx: dict) -> None:
        ok, error = await self.provider.void(key)

        async def t2(conn):
            if ok:
                await conn.execute(
                    "UPDATE payments SET status = 'VOIDED', last_error = NULL, updated_at = now() "
                    "WHERE payment_key = %s AND status NOT IN ('VOIDED', 'DECLINED')", (key,))  # keep a decline on record
                await self._reply(conn, ctx, "PaymentVoided", {"payment_key": key, "status": "VOIDED"})
            else:
                # No reply: the orchestrator resends VoidPayment; after the last attempt the Saga is
                # parked in NEEDS_ATTENTION for an operator (SAGA.md §7).
                await conn.execute("UPDATE payments SET last_error = %s, updated_at = now() WHERE payment_key = %s",
                                   (error, key))

        await self.db.run_txn(t2, op="payment_void")
        log.info("payment void finished", extra={"payment_key": key, "voided": ok, "error": error})
        if ok:
            self.relay.wake()

    # ------------------------------------------------------------------ helpers
    def _spawn(self, coro) -> None:
        if self._closing:                   # shutting down: the orchestrator will resend the command
            coro.close()
            return

        async def guarded():
            try:
                async with self._slots:
                    await coro
            except asyncio.CancelledError:
                raise
            except Exception:
                # Nothing is lost: the Saga's recovery loop resends the command and we try again.
                log.exception("payment step failed – waiting for the orchestrator to resend")
        task = asyncio.create_task(guarded())
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    async def stop(self) -> None:
        """Stop accepting work and cancel in-flight provider calls. Safe: an unfinished step has sent no
        reply, so the orchestrator resends it to a running replica (same payment key)."""
        self._closing = True
        for task in list(self._tasks):
            task.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)

    @staticmethod
    async def _reply(conn, ctx: dict, msg_type: str, extra: dict) -> None:
        await outbox.enqueue(
            conn, message_id=ctx["reply_id"], exchange="tr.replies", routing_key="order", msg_type=msg_type,
            body={**ctx["body"], **extra}, correlation_id=ctx["body"].get("saga_id"),
            headers={"x-request-id": ctx["request_id"]})


async def list_payments(db: Database, username: str, limit: int = 100) -> list[dict]:
    async def q(conn):
        cur = await conn.execute(
            "SELECT payment_key, order_id, amount_cents, status, payment_method, created_at, updated_at "
            "FROM payments WHERE username = %s ORDER BY created_at DESC LIMIT %s", (username, limit))
        return await cur.fetchall()
    return [{"payment_key": str(k), "order_id": str(o), "amount_cents": a, "status": s, "payment_method": m,
             "created_at": c.isoformat(), "updated_at": u.isoformat()}
            for k, o, a, s, m, c, u in await db.run_txn(q, op="list_payments")]
