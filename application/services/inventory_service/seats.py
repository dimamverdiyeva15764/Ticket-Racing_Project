"""Seat engine: the commands of the purchase Saga that inventory-service executes.

Every state change is ONE conditional UPDATE on the seat row, inside the consumer's serializable
transaction (inbox insert + UPDATE + reply in the outbox). The WHERE clause is the business rule:
the row changes only if the seat is really free (or held by this very order). Two concurrent holds
on one seat cannot both match: CockroachDB serializes them and the loser sees 0 rows (or restarts
with 40001 and then sees 0 rows) – SAF-1.

Idempotency: the hold token is the order_id. Re-running a ReserveSeat for the same order finds the
seat already held with that token and answers SeatReserved again without changing anything."""
from __future__ import annotations

import logging

from trcommon import outbox
from trcommon.consumer import PermanentError
from trcommon.metrics import HOLDS

log = logging.getLogger(__name__)

_FREE = "(status = 'AVAILABLE' OR (status = 'HELD' AND hold_expires < now()))"


async def handle_command(conn, msg_type: str, body: dict, message):
    try:
        if msg_type == "ReserveSeat":
            reply_type, reply = await reserve(conn, body)
        elif msg_type == "ReleaseSeat":
            reply_type, reply = await release(conn, body)
        elif msg_type == "LockSeatForPayment":
            reply_type, reply = await lock_for_payment(conn, body)
        elif msg_type == "ConfirmSeat":
            reply_type, reply = await confirm(conn, body)
        else:
            reply_type, reply = "CommandRejected", {"reason": f"UNKNOWN_COMMAND:{msg_type}"}
    except KeyError as exc:
        raise PermanentError(f"missing field {exc}") from exc

    base = {k: body.get(k) for k in ("saga_id", "step", "attempt", "order_id")}
    await outbox.enqueue(
        conn,
        message_id=f"{message.message_id}:reply",
        exchange="tr.replies", routing_key="order", msg_type=reply_type,
        body={**base, **reply}, correlation_id=body.get("saga_id"),
        headers={"x-request-id": (message.headers or {}).get("x-request-id")},
    )
    return None

# Holding 120 seconds for the customer
async def reserve(conn, body: dict) -> tuple[str, dict]:
    order_id, event_id, section = body["order_id"], body["event_id"], body["section"]
    hold_seconds = int(body.get("hold_seconds") or 120)

    # 1. Already held by this order? (duplicate or re-sent command) -> same answer, no change.
    cur = await conn.execute(
        "SELECT seat_no, hold_expires FROM seats WHERE hold_token = %s AND event_id = %s AND section = %s "
        "AND status IN ('HELD', 'PAYING', 'SOLD')", (order_id, event_id, section))
    row = await cur.fetchone()
    if row:
        HOLDS.labels("repeat").inc()
        return "SeatReserved", {"seat_no": row[0], "expires_at": row[1].isoformat()}

    # 2. Candidate seats: the requested one, or up to 3 random free seats for best-available.
    #    Random choice spreads concurrent buyers over the section instead of all fighting for seat 1.
    if body.get("seat_no"):
        candidates = [int(body["seat_no"])]
    else:
        cur = await conn.execute(
            f"SELECT seat_no FROM seats WHERE event_id = %s AND section = %s AND {_FREE} ORDER BY random() LIMIT 3",
            (event_id, section))
        candidates = [r[0] for r in await cur.fetchall()]

    # 3. Try them one by one with a conditional UPDATE. 1 row = we own it; 0 rows = someone else does.
    for seat_no in candidates:
        cur = await conn.execute(
            "UPDATE seats SET status = 'HELD', hold_token = %s, holder = %s, "
            "       hold_expires = now() + %s::INTERVAL, updated_at = now() "
            f"WHERE event_id = %s AND section = %s AND seat_no = %s AND {_FREE} "
            "RETURNING seat_no, hold_expires",
            (order_id, body.get("username"), f"{hold_seconds} seconds", event_id, section, seat_no))
        won = await cur.fetchone()
        if won:
            HOLDS.labels("held").inc()
            return "SeatReserved", {"seat_no": won[0], "expires_at": won[1].isoformat()}

    cur = await conn.execute("SELECT 1 FROM sections WHERE event_id = %s AND section = %s", (event_id, section))
    reason = "SEAT_TAKEN" if await cur.fetchone() else "UNKNOWN_SECTION"
    if reason == "SEAT_TAKEN" and not body.get("seat_no"):
        reason = "NO_SEAT_AVAILABLE" if not candidates else "SEAT_TAKEN"
    HOLDS.labels("unavailable").inc()
    return "SeatUnavailable", {"reason": reason}


async def release(conn, body: dict) -> tuple[str, dict]:
    """Release a HELD or PAYING seat (also the compensation after a declined payment), but only if this
    order holds it. Releasing twice is harmless: the second time 0 rows match and the answer is
    released=false (still a success). A SOLD seat is never released (point of no return, SAGA.md §7)."""
    cur = await conn.execute(
        "UPDATE seats SET status = 'AVAILABLE', hold_token = NULL, holder = NULL, hold_expires = NULL, updated_at = now() "
        "WHERE hold_token = %s AND event_id = %s AND section = %s AND status IN ('HELD', 'PAYING') RETURNING seat_no",
        (body["order_id"], body["event_id"], body["section"]))
    released = await cur.fetchone() is not None
    return "SeatReleased", {"released": released}


async def lock_for_payment(conn, body: dict) -> tuple[str, dict]:
    """Saga step S2: HELD -> PAYING, only if this order holds the seat and the hold has not expired.
    A PAYING seat is never swept or given to anyone else, so the payment can finish without racing the
    hold timer. The price is read here: the amount charged comes from inventory, never from the client.
    Idempotent: a seat already PAYING (or SOLD) with this token answers SeatLocked again."""
    order_id, event_id, section = body["order_id"], body["event_id"], body["section"]
    cur = await conn.execute(
        "UPDATE seats SET status = 'PAYING', updated_at = now() "
        "WHERE hold_token = %s AND event_id = %s AND section = %s AND status = 'HELD' AND hold_expires >= now() "
        "RETURNING seat_no", (order_id, event_id, section))
    row = await cur.fetchone()
    if row is None:
        cur = await conn.execute(
            "SELECT seat_no FROM seats WHERE hold_token = %s AND event_id = %s AND section = %s "
            "AND status IN ('PAYING', 'SOLD')", (order_id, event_id, section))
        row = await cur.fetchone()
        if row is None:
            return "SeatLockFailed", {"reason": "HOLD_EXPIRED"}
    cur = await conn.execute("SELECT price_cents FROM sections WHERE event_id = %s AND section = %s",
                             (event_id, section))
    price = await cur.fetchone()
    if price is None:
        raise PermanentError("section does not exist")
    return "SeatLocked", {"seat_no": row[0], "amount_cents": int(price[0])}


async def confirm(conn, body: dict) -> tuple[str, dict]:
    """Saga step S4: PAYING -> SOLD for this order. Idempotent: a seat already SOLD with this token
    answers SeatConfirmed again. Anything else is a permanent failure (ConfirmFailed); the orchestrator
    then voids the payment and releases the seat."""
    order_id, event_id, section = body["order_id"], body["event_id"], body["section"]
    cur = await conn.execute(
        "UPDATE seats SET status = 'SOLD', hold_expires = NULL, updated_at = now() "
        "WHERE hold_token = %s AND event_id = %s AND section = %s AND status = 'PAYING' RETURNING seat_no",
        (order_id, event_id, section))
    row = await cur.fetchone()
    if row is not None:
        HOLDS.labels("sold").inc()
    else:
        cur = await conn.execute(
            "SELECT seat_no FROM seats WHERE hold_token = %s AND event_id = %s AND section = %s AND status = 'SOLD'",
            (order_id, event_id, section))
        row = await cur.fetchone()
        if row is None:
            return "ConfirmFailed", {"reason": "SEAT_NOT_PAYING"}
    return "SeatConfirmed", {"seat_no": row[0]}
