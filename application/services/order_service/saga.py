"""Saga orchestrator – the purchase workflow (docs/design/SAGA.md, bonus B1).

Implemented in the Phase 2 baseline: the hold part of the Saga
    RESERVING --SeatReserved--> HELD --buyer release--> RELEASING --SeatReleased--> CANCELLED
    RESERVING --SeatUnavailable--> REJECTED          HELD --HoldExpired--> EXPIRED
The payment part (LOCKING, AUTHORISING, CONFIRMING, VOIDING) is backlog (FR-05).

Rules that make it crash-safe:
  * The Saga state lives in the `sagas` table. Every transition is ONE local transaction that
    (a) checks the current state, (b) updates it, (c) appends to saga_log, (d) writes the next command
    to the outbox. A transition from the wrong state is ignored (late or duplicate reply).
  * Timers are rows (`next_action_at`), not memory. The recovery loop in every replica resends
    commands whose reply did not arrive and gives up after SAGA_MAX_ATTEMPTS (compensation).
    If a replica crashes, the other replica's loop continues its Sagas.
  * A re-sent command gets a new message_id (attempt number); inventory answers idempotently
    because the hold token is the order_id.
"""
from __future__ import annotations

import asyncio
import logging
import random
import uuid
from datetime import datetime, timedelta

from trcommon import outbox
from trcommon.db import Database
from trcommon.log import request_id_var
from trcommon.metrics import SAGA_RECOVERY_ACTIONS, SAGA_TRANSITIONS
from trcommon.outbox import OutboxRelay

from .waiters import Waiters

log = logging.getLogger(__name__)

RESERVE, RELEASE = "RESERVE", "RELEASE"
HELD_GRACE = timedelta(seconds=15)       # wait this long after hold expiry for the HoldExpired event


class Orchestrator:
    def __init__(self, db: Database, relay: OutboxRelay, waiters: Waiters, settings):
        self.db = db
        self.relay = relay
        self.waiters = waiters
        self.s = settings
        self.on_order_changed = waiters.notify      # replaced by main.py with a cross-replica broadcast

    # ------------------------------------------------------------------ start / buyer actions
    async def start(self, conn, *, order_id: uuid.UUID, username: str, event_id: uuid.UUID, section: str,
                    seat_no: int | None, best_available: bool) -> None:
        """Called inside the create-order transaction: order + Saga + first command commit together."""
        await conn.execute(
            "INSERT INTO orders (order_id, username, event_id, section, seat_no, best_available, status) "
            "VALUES (%s, %s, %s, %s, %s, %s, 'PENDING')",
            (order_id, username, event_id, section, seat_no, best_available))
        await conn.execute(
            "INSERT INTO sagas (saga_id, state, current_step, attempt, next_action_at) "
            "VALUES (%s, 'RESERVING', %s, 1, now() + %s::INTERVAL)",
            (order_id, RESERVE, f"{self.s.saga_step_timeout_s} seconds"))
        await self._log(conn, order_id, None, "RESERVING", "order created")
        await self._send(conn, order_id, RESERVE, 1)
        SAGA_TRANSITIONS.labels("NONE", "RESERVING").inc()

    async def request_release(self, conn, order_id) -> str:
        """Buyer releases a hold (FR-06). Returns the Saga state after the call."""
        state = await self._lock_state(conn, order_id)
        if state == "HELD":
            await self._transition(conn, order_id, state, "RELEASING", cause="buyer release",
                                   step=RELEASE, attempt=1, next_in=self.s.saga_step_timeout_s)
            await self._send(conn, order_id, RELEASE, 1)
            return "RELEASING"
        return state

    # ------------------------------------------------------------------ replies and events
    async def handle_message(self, conn, msg_type: str, body: dict, message):
        saga_id = body.get("saga_id") or body.get("order_id")
        state = await self._lock_state(conn, saga_id)
        if state is None:
            log.warning("message for unknown saga ignored", extra={"saga_id": saga_id, "type": msg_type})
            return None
        mid = message.message_id
        step = body.get("step")

        if msg_type == "SeatReserved" and step == RESERVE:
            if state == "RESERVING":
                expires = datetime.fromisoformat(body["expires_at"])
                await self._transition(conn, saga_id, state, "HELD", cause="SeatReserved", message_id=mid,
                                       step=None, deadline=expires, next_at=expires + HELD_GRACE)
                await self._order(conn, saga_id, "HELD", only_if=("PENDING",), seat_no=body["seat_no"], expires_at=expires)
            elif state in ("RELEASING", "CANCELLED", "REJECTED", "EXPIRED", "NEEDS_ATTENTION"):
                # Late reply after we gave up: the seat may now be held for nobody. Compensate.
                await self._log(conn, saga_id, state, state, "late SeatReserved – compensating release", mid)
                await self._send(conn, saga_id, RELEASE, int(body.get("attempt", 1)), suffix="late")
        elif msg_type == "SeatUnavailable" and step == RESERVE and state == "RESERVING":
            await self._transition(conn, saga_id, state, "REJECTED", cause=f"SeatUnavailable:{body.get('reason')}", message_id=mid)
            await self._order(conn, saga_id, "REJECTED", only_if=("PENDING",), reason=body.get("reason"))
        elif msg_type == "SeatReleased" and step == RELEASE and state == "RELEASING":
            await self._transition(conn, saga_id, state, "CANCELLED", cause="SeatReleased", message_id=mid)
            await self._order(conn, saga_id, "CANCELLED", only_if=("HELD",))
        elif msg_type == "CommandRejected" and state in ("RESERVING", "RELEASING"):
            target = "REJECTED" if state == "RESERVING" else "NEEDS_ATTENTION"
            await self._transition(conn, saga_id, state, target, cause=f"CommandRejected:{body.get('reason')}", message_id=mid)
            if target == "REJECTED":
                await self._order(conn, saga_id, "REJECTED", only_if=("PENDING",), reason=body.get("reason"))
            else:
                await self._order(conn, saga_id, "UNDER_REVIEW", only_if=("HELD",))
        elif msg_type == "HoldExpired" and state == "HELD":
            await self._transition(conn, saga_id, state, "EXPIRED", cause="HoldExpired", message_id=mid)
            await self._order(conn, saga_id, "EXPIRED", only_if=("HELD",))
        else:
            await self._log(conn, saga_id, state, state, f"ignored {msg_type} (step {step}) in state {state}", mid)
            return None
        order_id = str(saga_id)
        return lambda: self.on_order_changed(order_id)

    # ------------------------------------------------------------------ recovery loop
    async def recovery_loop(self) -> None:
        while True:
            await asyncio.sleep(self.s.saga_recovery_interval_s * random.uniform(0.8, 1.2))
            try:
                await self.recover_due()
            except Exception as exc:
                log.warning("saga recovery pass failed", extra={"error": str(exc)})

    async def recover_due(self, limit: int = 50) -> int:
        async def due(conn):
            cur = await conn.execute(
                "SELECT saga_id FROM sagas WHERE next_action_at <= now() ORDER BY next_action_at LIMIT %s", (limit,))
            return [r[0] for r in await cur.fetchall()]
        acted = 0
        for saga_id in await self.db.run_txn(due, op="saga_due"):
            try:
                if await self.db.run_txn(lambda c, sid=saga_id: self._recover_one(c, sid), op="saga_recover"):
                    acted += 1
            except Exception as exc:
                log.warning("recovering saga failed", extra={"saga_id": str(saga_id), "error": str(exc)})
        if acted:
            self.relay.wake()
        return acted

    async def _recover_one(self, conn, saga_id) -> bool:
        cur = await conn.execute(
            "SELECT state, current_step, attempt FROM sagas WHERE saga_id = %s AND next_action_at <= now() FOR UPDATE",
            (saga_id,))
        row = await cur.fetchone()
        if row is None:                     # another replica already handled it
            return False
        state, step, attempt = row
        max_attempts = self.s.saga_max_attempts
        if state in ("RESERVING", "RELEASING") and attempt < max_attempts:
            nxt = attempt + 1
            await self._transition(conn, saga_id, state, state, cause=f"no reply – resend {step} attempt {nxt}",
                                   step=step, attempt=nxt, next_in=self._backoff(nxt))
            await self._send(conn, saga_id, step, nxt)
            SAGA_RECOVERY_ACTIONS.labels(state, "resend").inc()
        elif state == "RESERVING":
            # Gave up waiting: the hold may or may not exist. Compensate with a release (safe either way).
            await self._transition(conn, saga_id, state, "RELEASING", cause="reserve timed out – compensating",
                                   step=RELEASE, attempt=1, next_in=self.s.saga_step_timeout_s)
            await self._order(conn, saga_id, "REJECTED", only_if=("PENDING",), reason="RESERVATION_TIMEOUT")
            await self._send(conn, saga_id, RELEASE, 1)
            SAGA_RECOVERY_ACTIONS.labels(state, "compensate").inc()
        elif state == "RELEASING":
            await self._transition(conn, saga_id, state, "NEEDS_ATTENTION", cause="release kept failing")
            await self._order(conn, saga_id, "UNDER_REVIEW", only_if=("HELD",))
            SAGA_RECOVERY_ACTIONS.labels(state, "needs_attention").inc()
        elif state == "HELD":
            # Hold deadline + grace passed and no HoldExpired event arrived: the hold is over anyway.
            await self._transition(conn, saga_id, state, "EXPIRED", cause="hold deadline passed (recovery)")
            await self._order(conn, saga_id, "EXPIRED", only_if=("HELD",))
            SAGA_RECOVERY_ACTIONS.labels(state, "expire").inc()
        else:
            await conn.execute("UPDATE sagas SET next_action_at = NULL WHERE saga_id = %s", (saga_id,))
            return False
        return True

    def _backoff(self, attempt: int) -> float:
        return min(self.s.saga_step_timeout_s * 2 ** (attempt - 1), 30) * random.uniform(0.9, 1.1)

    # ------------------------------------------------------------------ helpers
    @staticmethod
    async def _lock_state(conn, saga_id) -> str | None:
        cur = await conn.execute("SELECT state FROM sagas WHERE saga_id = %s FOR UPDATE", (saga_id,))
        row = await cur.fetchone()
        return row[0] if row else None

    async def _transition(self, conn, saga_id, from_state: str, to_state: str, *, cause: str, message_id: str | None = None,
                          step: str | None = None, attempt: int = 1, next_in: float | None = None,
                          next_at: datetime | None = None, deadline: datetime | None = None) -> None:
        await conn.execute(
            "UPDATE sagas SET state = %s, current_step = %s, attempt = %s, "
            "  next_action_at = COALESCE(now() + %s::INTERVAL, %s::TIMESTAMPTZ), deadline_at = %s, "
            "  version = version + 1, updated_at = now() "
            "WHERE saga_id = %s AND state = %s",
            (to_state, step, attempt, f"{next_in} seconds" if next_in is not None else None, next_at, deadline,
             saga_id, from_state))
        await self._log(conn, saga_id, from_state, to_state, cause, message_id)
        if from_state != to_state:
            SAGA_TRANSITIONS.labels(from_state, to_state).inc()
            log.info("saga transition", extra={"saga_id": str(saga_id), "from": from_state, "to": to_state, "cause": cause})

    @staticmethod
    async def _log(conn, saga_id, from_state, to_state, cause, message_id=None) -> None:
        await conn.execute(
            "INSERT INTO saga_log (saga_id, from_state, to_state, cause, message_id) VALUES (%s, %s, %s, %s, %s)",
            (saga_id, from_state, to_state, cause, message_id))

    @staticmethod
    async def _order(conn, order_id, status, *, only_if: tuple[str, ...], seat_no=None, expires_at=None, reason=None) -> None:
        await conn.execute(
            "UPDATE orders SET status = %s, seat_no = COALESCE(%s, seat_no), expires_at = COALESCE(%s, expires_at), "
            "reason = COALESCE(%s, reason), updated_at = now() WHERE order_id = %s AND status = ANY(%s)",
            (status, seat_no, expires_at, reason, order_id, list(only_if)))

    async def _send(self, conn, saga_id, step: str, attempt: int, suffix: str = "") -> None:
        cur = await conn.execute(
            "SELECT username, event_id, section, seat_no, best_available FROM orders WHERE order_id = %s", (saga_id,))
        username, event_id, section, seat_no, best = await cur.fetchone()
        sid = str(saga_id)
        body = {"saga_id": sid, "step": step, "attempt": attempt, "order_id": sid,
                "event_id": str(event_id), "section": section, "seat_no": seat_no}
        if step == RESERVE:
            msg_type = "ReserveSeat"
            body.update(username=username, best_available=best, hold_seconds=self.s.hold_seconds)
        else:
            msg_type = "ReleaseSeat"
        await outbox.enqueue(
            conn, message_id=f"{sid}:{step}:{attempt}{(':' + suffix) if suffix else ''}",
            exchange="tr.commands", routing_key="inventory", msg_type=msg_type, body=body,
            correlation_id=sid, headers={"x-request-id": request_id_var.get()})
