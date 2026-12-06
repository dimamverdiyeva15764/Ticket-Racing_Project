"""Seat engine (inventory_service.seats) and sweeper against CockroachDB, in the isolated tests_db."""
import asyncio
import uuid
from types import SimpleNamespace

import pytest
from prometheus_client import REGISTRY

from inventory_service import seats, sweeper

pytestmark = pytest.mark.integration


async def make_event(db, sections: dict[str, int]) -> str:
    event_id = str(uuid.uuid4())

    async def txn(conn):
        await conn.execute("INSERT INTO events (event_id, name, starts_at, sale_opens_at, created_by) "
                           "VALUES (%s, 'it', now() + INTERVAL '30 days', now(), 'tests')", (event_id,))
        for s, n in sections.items():
            await conn.execute("INSERT INTO sections (event_id, section, price_cents, seat_count) VALUES (%s, %s, 100, %s)", (event_id, s, n))
            await conn.execute("INSERT INTO seats (event_id, section, seat_no) SELECT %s, %s, generate_series(1, %s)", (event_id, s, n))
    await db.run_txn(txn, op="it_event")
    return event_id


def reserve_body(event_id, section="A", seat_no=None, order_id=None, hold_seconds=120):
    oid = order_id or str(uuid.uuid4())
    return {"saga_id": oid, "step": "RESERVE", "attempt": 1, "order_id": oid, "username": "u",
            "event_id": event_id, "section": section, "seat_no": seat_no, "best_available": seat_no is None,
            "hold_seconds": hold_seconds}


async def reserve(db, body):
    return await db.run_txn(lambda c: seats.reserve(c, body), op="it_reserve")


async def seat(db, event_id, section, seat_no):
    async def q(conn):
        cur = await conn.execute("SELECT status, hold_token FROM seats WHERE event_id=%s AND section=%s AND seat_no=%s",
                                 (event_id, section, seat_no))
        return await cur.fetchone()
    return await db.run_txn(q, op="it_read")


async def test_hold_specific_seat_and_repeat_is_idempotent(tests_db):
    """FR-04 + SAF-5: hold seat 3; the same order asking again gets the same answer, nothing changes."""
    ev = await make_event(tests_db, {"A": 5})
    body = reserve_body(ev, seat_no=3)
    kind, reply = await reserve(tests_db, body)
    assert kind == "SeatReserved" and reply["seat_no"] == 3
    again = await reserve(tests_db, body)
    assert again == (kind, reply)
    assert await seat(tests_db, ev, "A", 3) == ("HELD", uuid.UUID(body["order_id"]))


async def test_taken_seat_is_unavailable_to_another_order(tests_db):
    """SAF-1: a held seat cannot be held by a different order."""
    ev = await make_event(tests_db, {"A": 5})
    await reserve(tests_db, reserve_body(ev, seat_no=1))
    kind, reply = await reserve(tests_db, reserve_body(ev, seat_no=1))
    assert kind == "SeatUnavailable" and reply["reason"] == "SEAT_TAKEN"


async def test_expired_hold_is_free_for_the_next_buyer(tests_db):
    """LIV-1 / AD-07: an expired hold is treated as free by the hold statement itself."""
    ev = await make_event(tests_db, {"A": 2})
    await reserve(tests_db, reserve_body(ev, seat_no=1, hold_seconds=1))
    await asyncio.sleep(1.5)
    second = reserve_body(ev, seat_no=1)
    kind, _ = await reserve(tests_db, second)
    assert kind == "SeatReserved"
    assert await seat(tests_db, ev, "A", 1) == ("HELD", uuid.UUID(second["order_id"]))


async def test_best_available_until_sold_out(tests_db):
    """FR-04 best-available: 3 seats, 4 buyers -> 3 distinct seats, then NO_SEAT_AVAILABLE."""
    ev = await make_event(tests_db, {"B": 3})
    results = [await reserve(tests_db, reserve_body(ev, section="B")) for _ in range(4)]
    held = [r[1]["seat_no"] for r in results if r[0] == "SeatReserved"]
    assert sorted(held) == [1, 2, 3]
    assert results[-1] == ("SeatUnavailable", {"reason": "NO_SEAT_AVAILABLE"})


async def test_unknown_section(tests_db):
    ev = await make_event(tests_db, {"A": 1})
    assert await reserve(tests_db, reserve_body(ev, section="ZZ", seat_no=1)) == ("SeatUnavailable", {"reason": "UNKNOWN_SECTION"})


async def test_release_only_by_owner_and_twice_is_harmless(tests_db):
    """FR-06 / SAF-3 (release part): only the holding order releases; a second release changes nothing."""
    ev = await make_event(tests_db, {"A": 3})
    owner = reserve_body(ev, seat_no=2)
    await reserve(tests_db, owner)
    stranger = {**owner, "order_id": str(uuid.uuid4())}
    assert await tests_db.run_txn(lambda c: seats.release(c, stranger), op="it_release") == ("SeatReleased", {"released": False})
    assert (await seat(tests_db, ev, "A", 2))[0] == "HELD"
    assert await tests_db.run_txn(lambda c: seats.release(c, owner), op="it_release") == ("SeatReleased", {"released": True})
    assert await tests_db.run_txn(lambda c: seats.release(c, owner), op="it_release") == ("SeatReleased", {"released": False})
    assert await seat(tests_db, ev, "A", 2) == ("AVAILABLE", None)


async def test_200_concurrent_holds_on_one_seat_have_exactly_one_winner(tests_db):
    """SAF-1 (core): 200 orders race for the same seat in parallel transactions -> exactly 1 winner."""
    ev = await make_event(tests_db, {"A": 1})
    before = REGISTRY.get_sample_value("tr_db_txn_retries_total", {"op": "it_race"}) or 0
    results = await asyncio.gather(*(
        tests_db.run_txn(lambda c, b=reserve_body(ev, seat_no=1): seats.reserve(c, b), op="it_race")
        for _ in range(200)), return_exceptions=True)
    errors = [r for r in results if isinstance(r, Exception)]
    winners = [r for r in results if not isinstance(r, Exception) and r[0] == "SeatReserved"]
    losers = [r for r in results if not isinstance(r, Exception) and r[0] == "SeatUnavailable"]
    assert not errors, errors[:3]
    assert len(winners) == 1 and len(losers) == 199
    print(f"\n200 concurrent holds: 1 winner, 199 SeatUnavailable, "
          f"{(REGISTRY.get_sample_value('tr_db_txn_retries_total', {'op': 'it_race'}) or 0) - before:.0f} serialization retries")


async def test_command_handler_writes_reply_to_outbox(tests_db):
    """FR-09: a ReserveSeat command produces a correlated SeatReserved reply in the outbox."""
    ev = await make_event(tests_db, {"A": 1})
    body = reserve_body(ev, seat_no=1)
    msg = SimpleNamespace(message_id=f"{body['saga_id']}:RESERVE:1", headers={"x-request-id": "r1"})
    await tests_db.run_txn(lambda c: seats.handle_command(c, "ReserveSeat", body, msg), op="it_cmd")
    for cmd in ("ConfirmSeat", "Bogus"):
        m = SimpleNamespace(message_id=f"{body['saga_id']}:{cmd}:1", headers={})
        await tests_db.run_txn(lambda c, cmd=cmd, m=m: seats.handle_command(c, cmd, body, m), op="it_cmd")

    async def replies(conn):
        cur = await conn.execute("SELECT message_id, msg_type, correlation_id, body FROM outbox WHERE correlation_id = %s ORDER BY created_at",
                                 (body["saga_id"],))
        return await cur.fetchall()
    rows = await tests_db.run_txn(replies, op="it_read")
    assert rows[0][0] == f"{body['saga_id']}:RESERVE:1:reply" and rows[0][1] == "SeatReserved"
    assert rows[0][3]["step"] == "RESERVE" and rows[0][3]["seat_no"] == 1
    # ConfirmSeat on a seat that is HELD (not PAYING) is a permanent failure; an unknown command is rejected
    assert [r[1] for r in rows[1:]] == ["ConfirmFailed", "CommandRejected"]


async def test_lock_confirm_and_release_for_payment(tests_db):
    """FR-05 seat steps: HELD -> PAYING (with the price) -> SOLD; each step idempotent; only the holder
    can lock; an expired hold cannot be locked; a PAYING seat is released by the compensation."""
    ev = await make_event(tests_db, {"A": 2})
    body = reserve_body(ev, seat_no=1)
    assert (await reserve(tests_db, body))[0] == "SeatReserved"
    stranger = {**body, "order_id": str(uuid.uuid4())}
    assert (await tests_db.run_txn(lambda c: seats.lock_for_payment(c, stranger)))[0] == "SeatLockFailed"
    for _ in range(2):                                             # repeat = same answer
        kind, reply = await tests_db.run_txn(lambda c: seats.lock_for_payment(c, body))
        assert kind == "SeatLocked" and reply["seat_no"] == 1 and reply["amount_cents"] >= 0
    assert (await seat(tests_db, ev, "A", 1))[0] == "PAYING"
    # nobody can take a PAYING seat, even after its hold time has passed
    async def age(conn):
        await conn.execute("UPDATE seats SET hold_expires = now() - INTERVAL '1 second' WHERE hold_token = %s", (body["order_id"],))
    await tests_db.run_txn(age)
    assert (await reserve(tests_db, reserve_body(ev, seat_no=1)))[0] == "SeatUnavailable"
    for _ in range(2):
        kind, reply = await tests_db.run_txn(lambda c: seats.confirm(c, body))
        assert kind == "SeatConfirmed" and reply["seat_no"] == 1
    assert (await seat(tests_db, ev, "A", 1))[0] == "SOLD"
    # a SOLD seat is never released by a (late) compensation
    assert (await tests_db.run_txn(lambda c: seats.release(c, body)))[1]["released"] is False
    assert (await seat(tests_db, ev, "A", 1))[0] == "SOLD"

    # seat 2: lock, then compensation releases the PAYING seat
    b2 = reserve_body(ev, seat_no=2)
    await reserve(tests_db, b2)
    await tests_db.run_txn(lambda c: seats.lock_for_payment(c, b2))
    assert (await tests_db.run_txn(lambda c: seats.release(c, b2)))[1]["released"] is True
    assert (await seat(tests_db, ev, "A", 2))[0] == "AVAILABLE"

    # expired HELD seat cannot be locked
    b3 = reserve_body(ev, seat_no=2)
    await reserve(tests_db, b3)
    async def expire(conn):
        await conn.execute("UPDATE seats SET hold_expires = now() - INTERVAL '1 second' WHERE hold_token = %s", (b3["order_id"],))
    await tests_db.run_txn(expire)
    kind, reply = await tests_db.run_txn(lambda c: seats.lock_for_payment(c, b3))
    assert kind == "SeatLockFailed" and reply["reason"] == "HOLD_EXPIRED"


async def test_sweeper_releases_expired_holds_and_emits_events(tests_db):
    """FR-06 / LIV-1: the sweeper frees expired holds and publishes HoldExpired via the outbox."""
    ev = await make_event(tests_db, {"A": 3})
    tokens = []
    for n in (1, 2):
        b = reserve_body(ev, seat_no=n, hold_seconds=1)
        tokens.append(b["order_id"])
        await reserve(tests_db, b)
    await reserve(tests_db, reserve_body(ev, seat_no=3, hold_seconds=600))      # not expired: must stay
    await asyncio.sleep(1.5)
    released = 0
    for _ in range(5):
        released += await sweeper.sweep_once(tests_db)
    assert released >= 2
    assert (await seat(tests_db, ev, "A", 1))[0] == "AVAILABLE" and (await seat(tests_db, ev, "A", 3))[0] == "HELD"

    async def events(conn):
        cur = await conn.execute("SELECT count(*) FROM outbox WHERE msg_type = 'HoldExpired' AND correlation_id = ANY(%s)", (tokens,))
        return (await cur.fetchone())[0]
    assert await tests_db.run_txn(events, op="it_read") == 2
