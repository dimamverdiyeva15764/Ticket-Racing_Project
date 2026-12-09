"""End-to-end tests of the purchase step (FR-05) through NGINX: confirm = lock seat -> authorise payment
-> sell seat, with declines, duplicates, concurrency, provider outage and expired holds."""
import asyncio
import uuid

import httpx
import pytest

from tests.conftest import auth, hold, make_db, publish

pytestmark = pytest.mark.e2e
PROVIDER = "http://payment-provider-mock:9000"
FINAL = {"CONFIRMED", "REJECTED", "CANCELLED", "EXPIRED", "UNDER_REVIEW"}


@pytest.fixture(scope="module")
async def payments_db():
    db = make_db("payments_db")
    await db.open()
    yield db
    await db.close()


async def confirm(http, token, order_id, method="pm_card_visa", key=None):
    return await http.post(f"/orders/{order_id}/confirm", headers=auth(token, key or str(uuid.uuid4())),
                           json={"payment_method": method})


async def wait_final(http, token, order_id, timeout=90):
    loop = asyncio.get_running_loop()
    deadline = loop.time() + timeout
    while True:
        order = (await http.get(f"/orders/{order_id}", headers=auth(token))).json()
        if order["status"] in FINAL or loop.time() > deadline:
            return order
        await asyncio.sleep(1)


async def seat_status(http, event_id, section, seat_no):
    seats = (await http.get(f"/events/{event_id}/seats", params={"section": section})).json()["seats"]
    return next(s["status"] for s in seats if s["seat_no"] == seat_no)


async def payment_rows(db, order_id):
    async def q(conn):
        cur = await conn.execute("SELECT status, amount_cents, payment_method FROM payments WHERE order_id = %s", (order_id,))
        return await cur.fetchall()
    return await db.run_txn(q)


async def test_confirm_pays_and_sells_the_seat(http, organizer, buyer, payments_db):
    ev = await publish(http, organizer[1], {"A": 3})
    oid = (await hold(http, buyer[1], ev, "A", 2)).json()["order_id"]
    r = await confirm(http, buyer[1], oid)
    assert r.status_code in (200, 202), r.text
    order = r.json() if r.json()["status"] in FINAL else await wait_final(http, buyer[1], oid)
    assert order["status"] == "CONFIRMED" and order["amount_cents"] == 1000 and order["payment_method"] == "pm_card_visa"
    assert await seat_status(http, ev, "A", 2) == "SOLD"
    assert await payment_rows(payments_db, oid) == [("AUTHORISED", 1000, "pm_card_visa")]
    mine = (await http.get("/payments", headers=auth(buyer[1]))).json()
    assert any(p["order_id"] == oid and p["status"] == "AUTHORISED" for p in mine)
    event = (await http.get(f"/events/{ev}")).json()
    assert event["sections"][0]["sold"] == 1 and event["sections"][0]["available"] == 2
    # a sold seat cannot be held again
    assert (await hold(http, buyer[1], ev, "A", 2)).status_code == 409


async def test_declined_payment_releases_the_seat(http, organizer, buyer, other_buyer, payments_db):
    ev = await publish(http, organizer[1], {"A": 1})
    oid = (await hold(http, buyer[1], ev, "A", 1)).json()["order_id"]
    r = await confirm(http, buyer[1], oid, "pm_card_declined")
    order = r.json() if r.json()["status"] in FINAL else await wait_final(http, buyer[1], oid)
    assert order["status"] == "CANCELLED" and order["reason"] == "PAYMENT_DECLINED"
    assert await seat_status(http, ev, "A", 1) == "AVAILABLE"
    assert [row[0] for row in await payment_rows(payments_db, oid)] == ["DECLINED"]
    # compensation worked: somebody else can now buy the seat
    assert (await hold(http, other_buyer[1], ev, "A", 1)).status_code == 200


async def test_duplicate_and_concurrent_confirms_charge_once(http, organizer, buyer, payments_db, orders_db):
    ev = await publish(http, organizer[1], {"A": 1})
    oid = (await hold(http, buyer[1], ev, "A", 1)).json()["order_id"]
    results = await asyncio.gather(*(confirm(http, buyer[1], oid) for _ in range(10)))
    assert all(r.status_code in (200, 202) for r in results), [r.text for r in results]
    assert (await wait_final(http, buyer[1], oid))["status"] == "CONFIRMED"
    again = await confirm(http, buyer[1], oid)                     # a late retry gets the same answer
    assert again.status_code == 200 and again.json()["status"] == "CONFIRMED"
    assert len(await payment_rows(payments_db, oid)) == 1
    switched = await confirm(http, buyer[1], oid, "pm_card_mastercard")  # never switch the card silently
    assert switched.status_code == 409 and switched.json()["error"] == "PAYMENT_METHOD_MISMATCH"

    async def q(conn):
        cur = await conn.execute("SELECT count(*) FROM saga_log WHERE saga_id = %s AND to_state = 'LOCKING' "
                                 "AND from_state = 'HELD'", (oid,))
        return (await cur.fetchone())[0]
    assert await orders_db.run_txn(q) == 1                           # one purchase started, not ten
    async with httpx.AsyncClient(base_url=PROVIDER, timeout=5) as p:
        assert (await p.get(f"/payments/{oid}")).json()["status"] == "AUTHORISED"


async def test_confirm_rules(http, organizer, buyer, other_buyer):
    ev = await publish(http, organizer[1], {"A": 2})
    oid = (await hold(http, buyer[1], ev, "A", 1)).json()["order_id"]
    bad = await http.post(f"/orders/{oid}/confirm", headers=auth(buyer[1], str(uuid.uuid4())),
                          json={"payment_method": "4111111111111111"})
    assert bad.status_code == 422                                    # only test tokens, never card numbers
    no_key = await http.post(f"/orders/{oid}/confirm", headers=auth(buyer[1]), json={"payment_method": "pm_card_visa"})
    assert no_key.status_code == 400
    assert (await confirm(http, other_buyer[1], oid)).status_code == 403
    assert (await http.post(f"/orders/{oid}/confirm", json={"payment_method": "pm_card_visa"})).status_code == 401
    released = await http.delete(f"/orders/{oid}", headers=auth(buyer[1], str(uuid.uuid4())))
    assert released.json()["status"] == "CANCELLED"
    late = await confirm(http, buyer[1], oid)
    assert late.status_code == 409 and late.json()["error"] == "NOT_CONFIRMABLE"


async def test_many_buyers_pay_concurrently_without_double_selling(http, organizer, buyers, payments_db):
    ev = await publish(http, organizer[1], {"A": 10})
    crowd = buyers[:20]
    holds = await asyncio.gather(*(hold(http, b[1], ev, "A") for b in crowd))       # 20 buyers, 10 seats
    won = [(b, r.json()["order_id"]) for b, r in zip(crowd, holds) if r.status_code == 200]
    assert len(won) == 10 and sum(r.status_code == 409 for r in holds) == 10
    await asyncio.gather(*(confirm(http, b[1], oid) for b, oid in won))
    finals = await asyncio.gather(*(wait_final(http, b[1], oid) for b, oid in won))
    assert [o["status"] for o in finals] == ["CONFIRMED"] * 10
    assert len({o["seat_no"] for o in finals}) == 10                                  # no seat sold twice
    section = (await http.get(f"/events/{ev}")).json()["sections"][0]
    assert (section["sold"], section["available"], section["held"]) == (10, 0, 0)


async def test_provider_outage_is_compensated(http, organizer, buyer, payments_db):
    """Every authorisation fails (503): the Saga retries with the same payment key, then voids the
    payment and releases the seat – nothing stays charged or locked (SAGA.md §9, invariants I3/I5)."""
    ev = await publish(http, organizer[1], {"A": 1})
    oid = (await hold(http, buyer[1], ev, "A", 1)).json()["order_id"]
    async with httpx.AsyncClient(base_url=PROVIDER, timeout=5) as p:
        await p.post("/admin/mode", json={"fail_rate": 1.0})
        try:
            r = await confirm(http, buyer[1], oid)
            assert r.status_code == 202 and r.json()["status"] == "PAYING"
            order = await wait_final(http, buyer[1], oid, timeout=150)
        finally:
            await p.post("/admin/mode", json={})
        assert order["status"] == "CANCELLED" and order["reason"] == "PAYMENT_TIMEOUT", order
        assert (await p.get(f"/payments/{oid}")).json()["status"] == "VOIDED"
    assert await seat_status(http, ev, "A", 1) == "AVAILABLE"
    assert [row[0] for row in await payment_rows(payments_db, oid)] == ["VOIDED"]


async def test_expired_hold_cannot_be_paid(http, organizer, buyer, inventory_db, payments_db):
    ev = await publish(http, organizer[1], {"A": 1})
    oid = (await hold(http, buyer[1], ev, "A", 1)).json()["order_id"]

    async def expire(conn):
        await conn.execute("UPDATE seats SET hold_expires = now() - INTERVAL '1 second' WHERE hold_token = %s", (oid,))
    await inventory_db.run_txn(expire)
    r = await confirm(http, buyer[1], oid)
    if r.status_code == 409:                      # the sweeper already expired the order
        assert r.json()["error"] == "NOT_CONFIRMABLE"
    else:
        order = r.json() if r.json()["status"] in FINAL else await wait_final(http, buyer[1], oid)
        assert order["status"] == "EXPIRED"
    assert await payment_rows(payments_db, oid) == []               # never charged
