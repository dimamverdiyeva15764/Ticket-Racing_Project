"""Saga orchestrator – the purchase workflow (docs/design/SAGA.md, bonus B1).

Hold part (FR-04, FR-06):
    RESERVING --SeatReserved--> HELD --buyer release--> RELEASING --SeatReleased--> CANCELLED
    RESERVING --SeatUnavailable--> REJECTED          HELD --HoldExpired--> EXPIRED
Purchase part (FR-05), started by the buyer's confirm request:
    HELD --confirm--> LOCKING --SeatLocked--> AUTHORISING --PaymentAuthorised--> CONFIRMING --SeatConfirmed--> COMPLETED
    LOCKING     --SeatLockFailed(HOLD_EXPIRED)--> EXPIRED
    AUTHORISING --PaymentDeclined--> RELEASING (compensation: seat back to AVAILABLE) --> CANCELLED
    AUTHORISING --PaymentUnknown / no reply--> resend (same payment key) ... max attempts --> VOIDING
    CONFIRMING  --ConfirmFailed (permanent)--> VOIDING --PaymentVoided--> RELEASING --> CANCELLED
    VOIDING / RELEASING exhausted --> NEEDS_ATTENTION (order UNDER_REVIEW)

Rules that make it crash-safe:
  * The Saga state lives in the `sagas` table. Every transition is ONE local transaction that
    (a) checks the current state, (b) updates it, (c) appends to saga_log, (d) writes the next command
    to the outbox. A transition from the wrong state is ignored (late or duplicate reply).
  * Timers are rows (`next_action_at`), not memory. The recovery loop in every replica resends
    commands whose reply did not arrive and, after SAGA_MAX_ATTEMPTS, compensates.
    If a replica crashes, the other replica's loop continues its Sagas.
  * A re-sent command gets a new message_id (attempt number); participants answer idempotently because
    the hold token AND the payment key are the order_id.
  * CONFIRMING is the point of no return (payment authorised, seat PAYING for this order): it is
    retried, never compensated on a timeout (SAGA.md §7).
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

RESERVE, RELEASE, LOCK, AUTHORISE, CONFIRM, VOID = "RESERVE", "RELEASE", "LOCK", "AUTHORISE", "CONFIRM", "VOID"
HELD_GRACE = timedelta(seconds=15)       # wait this long after hold expiry for the HoldExpired event

# step -> (command type, routing key of the participant)
COMMANDS = {
    RESERVE: ("ReserveSeat", "inventory"),
    RELEASE: ("ReleaseSeat", "inventory"),
    LOCK: ("LockSeatForPayment", "inventory"),
    CONFIRM: ("ConfirmSeat", "inventory"),
    AUTHORISE: ("AuthorisePayment", "payment"),
    VOID: ("VoidPayment", "payment"),
}
# Saga state that waits for a reply to this step
STEP_STATE = {RESERVE: "RESERVING", RELEASE: "RELEASING", LOCK: "LOCKING", AUTHORISE: "AUTHORISING",
              CONFIRM: "CONFIRMING", VOID: "VOIDING"}
PAYING_STATES = ("LOCKING", "AUTHORISING", "CONFIRMING", "VOIDING")
PARKED_RETRY_S = 60                       # NEEDS_ATTENTION: keep retrying the compensation, slowly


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

    async def request_confirm(self, conn, order_id, payment_method: str) -> str:
        """Buyer pays for a HELD order (FR-05). Returns the Saga state after the call.
        Only HELD moves on; any later state is returned unchanged, so repeating a confirm is harmless."""
        state = await self._lock_state(conn, order_id)
        if state == "HELD":
            await conn.execute("UPDATE orders SET payment_method = %s, updated_at = now() WHERE order_id = %s",
                               (payment_method, order_id))
            await self._transition(conn, order_id, state, "LOCKING", cause="buyer confirm",
                                   step=LOCK, attempt=1, next_in=self.s.saga_step_timeout_s)
            await self._order(conn, order_id, "PAYING", only_if=("HELD",))
            await self._send(conn, order_id, LOCK, 1)
            return "LOCKING"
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
        current = await self._current_step(conn, saga_id)
        # A reply to an older step or an older attempt's twin is fine as long as it answers the step we
        # are waiting for; replies to any other step are late and are only logged.
        expected = step is not None and STEP_STATE.get(step) == state and step == current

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
            else:
                return await self._ignored(conn, saga_id, state, msg_type, step, mid)
        elif msg_type == "SeatUnavailable" and step == RESERVE and state == "RESERVING":
            await self._transition(conn, saga_id, state, "REJECTED", cause=f"SeatUnavailable:{body.get('reason')}", message_id=mid)
            await self._order(conn, saga_id, "REJECTED", only_if=("PENDING",), reason=body.get("reason"))
        elif msg_type == "SeatReleased" and step == RELEASE and state == "RELEASING":
            await self._transition(conn, saga_id, state, "CANCELLED", cause="SeatReleased", message_id=mid)
            await self._order(conn, saga_id, "CANCELLED", only_if=("HELD", "PAYING", "UNDER_REVIEW"))
        elif msg_type == "HoldExpired" and state == "HELD":
            await self._transition(conn, saga_id, state, "EXPIRED", cause="HoldExpired", message_id=mid)
            await self._order(conn, saga_id, "EXPIRED", only_if=("HELD",))

        # ---- purchase part (FR-05)
        elif msg_type == "SeatLocked" and expected and state == "LOCKING":
            amount = int(body["amount_cents"])
            await conn.execute("UPDATE orders SET amount_cents = %s, updated_at = now() WHERE order_id = %s",
                               (amount, saga_id))
            await self._step(conn, saga_id, state, "AUTHORISING", AUTHORISE, cause="SeatLocked", message_id=mid)
        elif msg_type == "SeatLockFailed" and expected and state == "LOCKING":
            # The hold ran out before the lock: nothing was locked or charged, the sweeper frees the seat.
            await self._transition(conn, saga_id, state, "EXPIRED", cause=f"SeatLockFailed:{body.get('reason')}", message_id=mid)
            await self._order(conn, saga_id, "EXPIRED", only_if=("PAYING",), reason=body.get("reason"))
        elif msg_type == "PaymentAuthorised" and expected and state == "AUTHORISING":
            await self._step(conn, saga_id, state, "CONFIRMING", CONFIRM, cause="PaymentAuthorised", message_id=mid)
        elif msg_type == "PaymentDeclined" and expected and state == "AUTHORISING":
            # Nothing was charged: give the seat back (compensation of S2) and end as CANCELLED.
            await self._order(conn, saga_id, "PAYING", only_if=("PAYING",), reason="PAYMENT_DECLINED")
            await self._step(conn, saga_id, state, "RELEASING", RELEASE, cause="PaymentDeclined", message_id=mid)
        elif msg_type == "PaymentUnknown" and expected and state == "AUTHORISING":
            # Ambiguous provider outcome (SAGA.md §9): ask again with the same payment key after a backoff.
            await self._log(conn, saga_id, state, state, f"PaymentUnknown:{body.get('reason')} – will retry", mid)
            await conn.execute("UPDATE sagas SET next_action_at = now() + %s::INTERVAL, last_error = %s "
                               "WHERE saga_id = %s AND state = 'AUTHORISING'",
                               (f"{self._backoff(1)} seconds", str(body.get("reason")), saga_id))
            return None
        elif msg_type == "SeatConfirmed" and expected and state == "CONFIRMING":
            await self._transition(conn, saga_id, state, "COMPLETED", cause="SeatConfirmed", message_id=mid)
            await self._order(conn, saga_id, "CONFIRMED", only_if=("PAYING",))
        elif msg_type == "ConfirmFailed" and expected and state == "CONFIRMING":
            await self._order(conn, saga_id, "PAYING", only_if=("PAYING",), reason=f"CONFIRM_FAILED:{body.get('reason')}")
            await self._step(conn, saga_id, state, "VOIDING", VOID, cause=f"ConfirmFailed:{body.get('reason')}", message_id=mid)
        elif msg_type == "PaymentVoided" and step == VOID == current and state in ("VOIDING", "NEEDS_ATTENTION"):
            await self._step(conn, saga_id, state, "RELEASING", RELEASE, cause="PaymentVoided", message_id=mid)
        elif msg_type == "SeatReleased" and step == RELEASE == current and state == "NEEDS_ATTENTION":
            await self._transition(conn, saga_id, state, "CANCELLED", cause="SeatReleased (after attention)", message_id=mid)
            await self._order(conn, saga_id, "CANCELLED", only_if=("HELD", "PAYING", "UNDER_REVIEW"))

        elif msg_type == "CommandRejected" and (step is None or step == current) and (
                state in ("RESERVING", "RELEASING") or (state in PAYING_STATES and expected)):
            reason = body.get("reason")
            if state == "RESERVING":
                await self._transition(conn, saga_id, state, "REJECTED", cause=f"CommandRejected:{reason}", message_id=mid)
                await self._order(conn, saga_id, "REJECTED", only_if=("PENDING",), reason=reason)
            elif state in ("LOCKING", "AUTHORISING"):
                # Nothing charged (LOCKING) or the payment step refused the command: undo what exists.
                nxt, nstep = ("RELEASING", RELEASE) if state == "LOCKING" else ("VOIDING", VOID)
                await self._order(conn, saga_id, "PAYING", only_if=("PAYING",), reason=f"REJECTED:{reason}")
                await self._step(conn, saga_id, state, nxt, nstep, cause=f"CommandRejected:{reason}", message_id=mid)
            elif state == "CONFIRMING":
                await self._step(conn, saga_id, state, "VOIDING", VOID, cause=f"CommandRejected:{reason}", message_id=mid)
            else:                                   # RELEASING or VOIDING: a compensation itself failed
                await self._transition(conn, saga_id, state, "NEEDS_ATTENTION", cause=f"CommandRejected:{reason}", message_id=mid)
                await self._order(conn, saga_id, "UNDER_REVIEW", only_if=("HELD", "PAYING"))
        else:
            return await self._ignored(conn, saga_id, state, msg_type, step, mid)
        order_id = str(saga_id)
        return lambda: self.on_order_changed(order_id)

    async def _ignored(self, conn, saga_id, state, msg_type, step, mid):
        await self._log(conn, saga_id, state, state, f"ignored {msg_type} (step {step}) in state {state}", mid)
        return None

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
        changed: list[str] = []
        for saga_id in await self.db.run_txn(due, op="saga_due"):
            try:
                if await self.db.run_txn(lambda c, sid=saga_id: self._recover_one(c, sid), op="saga_recover"):
                    acted += 1
                    changed.append(str(saga_id))
            except Exception as exc:
                log.warning("recovering saga failed", extra={"saga_id": str(saga_id), "error": str(exc)})
        if acted:
            self.relay.wake()
            for order_id in changed:
                self.on_order_changed(order_id)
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
        resendable = step in COMMANDS and STEP_STATE[step] == state
        if resendable and (attempt < max_attempts or state == "CONFIRMING"):
            # CONFIRMING never gives up (point of no return); everything else resends a bounded number of times.
            nxt = attempt + 1
            await self._transition(conn, saga_id, state, state, cause=f"no reply – resend {step} attempt {nxt}",
                                   step=step, attempt=nxt, next_in=self._backoff(nxt))
            await self._send(conn, saga_id, step, nxt)
            SAGA_RECOVERY_ACTIONS.labels(state, "resend").inc()
        elif state == "RESERVING":
            # Gave up waiting: the hold may or may not exist. Compensate with a release (safe either way).
            await self._order(conn, saga_id, "REJECTED", only_if=("PENDING",), reason="RESERVATION_TIMEOUT")
            await self._step(conn, saga_id, state, "RELEASING", RELEASE, cause="reserve timed out – compensating")
            SAGA_RECOVERY_ACTIONS.labels(state, "compensate").inc()
        elif state == "LOCKING":
            # Lock never answered: the seat is HELD or PAYING for us, nothing is charged. Release it.
            await self._order(conn, saga_id, "PAYING", only_if=("PAYING",), reason="PAYMENT_TIMEOUT")
            await self._step(conn, saga_id, state, "RELEASING", RELEASE, cause="lock timed out – compensating")
            SAGA_RECOVERY_ACTIONS.labels(state, "compensate").inc()
        elif state == "AUTHORISING":
            # Payment outcome still unknown after all attempts: void (safe whether or not it was authorised).
            await self._order(conn, saga_id, "PAYING", only_if=("PAYING",), reason="PAYMENT_TIMEOUT")
            await self._step(conn, saga_id, state, "VOIDING", VOID, cause="payment outcome unknown – voiding")
            SAGA_RECOVERY_ACTIONS.labels(state, "compensate").inc()
        elif state in ("RELEASING", "VOIDING"):
            # Parked for an operator (SAGA.md §7), but the compensation keeps being retried slowly and its
            # late reply is still accepted, so neither a PAYING seat nor an authorisation is left behind.
            await self._transition(conn, saga_id, state, "NEEDS_ATTENTION", cause=f"{step} kept failing",
                                   step=step, attempt=attempt, next_in=PARKED_RETRY_S)
            await self._order(conn, saga_id, "UNDER_REVIEW", only_if=("HELD", "PAYING"))
            log.error("saga needs attention", extra={"saga_id": str(saga_id), "step": step})
            SAGA_RECOVERY_ACTIONS.labels(state, "needs_attention").inc()
        elif state == "NEEDS_ATTENTION" and step in (VOID, RELEASE):
            nxt = attempt + 1
            await self._transition(conn, saga_id, state, state, cause=f"parked – retry {step} attempt {nxt}",
                                   step=step, attempt=nxt, next_in=PARKED_RETRY_S)
            await self._send(conn, saga_id, step, nxt)
            SAGA_RECOVERY_ACTIONS.labels(state, "resend").inc()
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

    @staticmethod
    async def _current_step(conn, saga_id) -> str | None:
        cur = await conn.execute("SELECT current_step FROM sagas WHERE saga_id = %s", (saga_id,))
        row = await cur.fetchone()
        return row[0] if row else None

    async def _step(self, conn, saga_id, from_state: str, to_state: str, step: str, *, cause: str,
                    message_id: str | None = None) -> None:
        """Move to the state that waits for `step` and send its command (attempt 1) in the same transaction."""
        await self._transition(conn, saga_id, from_state, to_state, cause=cause, message_id=message_id,
                               step=step, attempt=1, next_in=self.s.saga_step_timeout_s)
        await self._send(conn, saga_id, step, 1)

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
            "SELECT username, event_id, section, seat_no, best_available, amount_cents, payment_method "
            "FROM orders WHERE order_id = %s", (saga_id,))
        username, event_id, section, seat_no, best, amount, method = await cur.fetchone()
        sid = str(saga_id)
        msg_type, routing_key = COMMANDS[step]
        body = {"saga_id": sid, "step": step, "attempt": attempt, "order_id": sid,
                "event_id": str(event_id), "section": section, "seat_no": seat_no}
        if step == RESERVE:
            body.update(username=username, best_available=best, hold_seconds=self.s.hold_seconds)
        elif step in (AUTHORISE, VOID):
            # The payment key is the order_id: the provider returns the first result for a repeated key.
            body.update(payment_key=sid, amount_cents=amount, payment_method=method, username=username)
        await outbox.enqueue(
            conn, message_id=f"{sid}:{step}:{attempt}{(':' + suffix) if suffix else ''}",
            exchange="tr.commands", routing_key=routing_key, msg_type=msg_type, body=body,
            correlation_id=sid, headers={"x-request-id": request_id_var.get()})
