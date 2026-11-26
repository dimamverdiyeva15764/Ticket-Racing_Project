"""End-to-end tests through NGINX against the running system (all services, broker, 3-node cluster)."""
import asyncio
import uuid

import pytest

from tests.conftest import PASSWORD, auth, hold, new_user, publish

pytestmark = pytest.mark.e2e


# ------------------------------------------------------------------ FR-01, SAF-4, SEC-1
async def test_register_login_and_wrong_password(http):
    """FR-01: register, log in, get a 30-minute bearer token; wrong password is 401."""
    name, token = await new_user(http, "buyer")
    r = await http.post("/auth/login", json={"username": name, "password": "wrong-password"})
    assert r.status_code == 401 and r.json()["error"] == "INVALID_CREDENTIALS"
    r = await http.post("/auth/login", json={"username": name, "password": PASSWORD})
    assert r.json()["expires_in"] == 1800 and r.json()["token_type"] == "bearer"


async def test_100_concurrent_registrations_of_one_name_exactly_one_succeeds(http):
    """SAF-4: 100 concurrent registrations of one username -> exactly 1 x 201, 99 x 409."""
    name = f"race_{uuid.uuid4().hex[:10]}"
    results = await asyncio.gather(*(
        http.post("/auth/register", json={"username": name, "password": PASSWORD, "role": "buyer"}) for _ in range(100)))
    codes = sorted(r.status_code for r in results)
    assert codes.count(201) == 1 and codes.count(409) == 99, codes


async def test_state_changing_requests_need_authentication(http, organizer):
    """SEC-1: no token / forged token -> 401 on every state-changing endpoint."""
    ev = await publish(http, organizer[1], {"A": 1})
    calls = [
        ("POST", "/events", {"name": "x"}),
        ("POST", "/orders", {"event_id": ev, "section": "A", "seat_no": 1}),
        ("DELETE", f"/orders/{uuid.uuid4()}", None),
        ("POST", f"/orders/{uuid.uuid4()}/confirm", None),
    ]
    for method, path, body in calls:
        for headers in ({}, {"Authorization": "Bearer forged.token.value"}):
            r = await http.request(method, path, json=body, headers={**headers, "Idempotency-Key": str(uuid.uuid4())})
            assert r.status_code == 401, (method, path, r.status_code, r.text)
            assert r.json()["error"] in ("UNAUTHENTICATED", "TOKEN_EXPIRED")


async def test_roles_are_enforced(http, organizer, buyer):
    """SEC-2 (role part): a buyer cannot publish events; an organizer cannot place orders."""
    r = await http.post("/events", headers=auth(buyer[1]), json={
        "name": "x", "starts_at": "2027-01-01T00:00:00Z", "sale_opens_at": "2026-01-01T00:00:00Z",
        "sections": [{"section": "A", "seat_count": 1, "price_cents": 1}]})
    assert r.status_code == 403
    ev = await publish(http, organizer[1], {"A": 1})
    r = await hold(http, organizer[1], ev, "A", 1)
    assert r.status_code == 403


# ------------------------------------------------------------------ FR-02, FR-03, MC-3
async def test_publish_creates_seats_one_range_per_section_and_browse(http, organizer, inventory_db):
    """FR-02 + FR-03 + MC-3/SCL-2: publishing creates every seat in one transaction and one range per
    section; anyone can browse without logging in."""
    ev = await publish(http, organizer[1], {"A": 50, "B": 20, "C": 1}, name="Range Test")
    events = (await http.get("/events")).json()
    mine = next(e for e in events if e["event_id"] == ev)
    assert {s["section"]: s["seat_count"] for s in mine["sections"]} == {"A": 50, "B": 20, "C": 1}
    seatmap = (await http.get(f"/events/{ev}/seats", params={"section": "A"})).json()
    assert len(seatmap["seats"]) == 50 and {s["status"] for s in seatmap["seats"]} == {"AVAILABLE"}

    async def range_of_first_seat(conn, section):
        # which range holds seat 1 of this section? (keys print the UUID as raw bytes, so ask by row)
        cur = await conn.execute(
            f"SELECT range_id, start_key FROM [SHOW RANGE FROM TABLE seats FOR ROW ('{uuid.UUID(ev)}'::UUID, '{section}', 1)]")
        return await cur.fetchone()
    found = {s: await inventory_db.run_txn(lambda c, s=s: range_of_first_seat(c, s), op="it_ranges") for s in ("A", "B", "C")}
    assert len({rid for rid, _ in found.values()}) == 3, found          # three different ranges ...
    for section, (_, start_key) in found.items():
        assert start_key.endswith(f'/"{section}"'), (section, start_key)  # ... each starting at its section


async def test_invalid_event_is_rejected(http, organizer):
    """Input validation: > 50 seats per section is refused (keeps ranges small, SCL-2)."""
    r = await http.post("/events", headers=auth(organizer[1]), json={
        "name": "x", "starts_at": "2027-01-01T00:00:00Z", "sale_opens_at": "2026-01-01T00:00:00Z",
        "sections": [{"section": "A", "seat_count": 51, "price_cents": 1}]})
    assert r.status_code == 422 and r.json()["error"] == "VALIDATION_ERROR"
    r = await http.get(f"/events/{uuid.uuid4()}/seats", params={"section": "A"})
    assert r.status_code == 404


# ------------------------------------------------------------------ FR-04, FR-06, FR-09, SAF-1, SAF-5
async def test_hold_shows_on_seat_map_and_only_owner_sees_order(http, organizer, buyer, other_buyer):
    """FR-04 + FR-09: a hold goes API -> outbox -> RabbitMQ -> inventory -> reply -> Saga; 120 s hold."""
    ev = await publish(http, organizer[1], {"A": 5})
    r = await hold(http, buyer[1], ev, "A", 2)
    assert r.status_code == 200, r.text
    order = r.json()
    assert order["status"] == "HELD" and order["seat_no"] == 2 and order["expires_at"]
    seatmap = (await http.get(f"/events/{ev}/seats", params={"section": "A"})).json()
    assert seatmap["seats"][1] == {"seat_no": 2, "status": "HELD"}
    assert (await http.get(f"/orders/{order['order_id']}", headers=auth(buyer[1]))).json()["status"] == "HELD"
    assert (await http.get(f"/orders/{order['order_id']}", headers=auth(other_buyer[1]))).status_code == 403


async def test_idempotency_key_returns_same_order(http, organizer, buyer):
    """SAF-5 / MC-7: same key -> same order; same key + other body -> 422; no key -> 400."""
    ev = await publish(http, organizer[1], {"A": 5})
    key = str(uuid.uuid4())
    first = await hold(http, buyer[1], ev, "A", 1, key=key)
    second = await hold(http, buyer[1], ev, "A", 1, key=key)
    assert first.status_code == second.status_code == 200
    assert first.json()["order_id"] == second.json()["order_id"]
    other = await hold(http, buyer[1], ev, "A", 2, key=key)
    assert other.status_code == 422 and other.json()["error"] == "IDEMPOTENCY_KEY_REUSED"
    r = await http.post("/orders", headers=auth(buyer[1]), json={"event_id": ev, "section": "A", "seat_no": 3})
    assert r.status_code == 400 and r.json()["error"] == "IDEMPOTENCY_KEY_MISSING"


async def test_concurrent_duplicate_requests_create_one_order(http, organizer, buyer, orders_db):
    """SAF-5: 10 copies of the same request sent at the same moment (to both replicas) -> one order."""
    ev = await publish(http, organizer[1], {"A": 5})
    key = str(uuid.uuid4())
    results = await asyncio.gather(*(hold(http, buyer[1], ev, "A", 4, key=key) for _ in range(10)))
    ids = {r.json()["order_id"] for r in results}
    assert len(ids) == 1 and all(r.status_code == 200 for r in results)

    async def count(conn):
        cur = await conn.execute("SELECT count(*) FROM orders WHERE event_id = %s", (ev,))
        return (await cur.fetchone())[0]
    assert await orders_db.run_txn(count, op="it_read") == 1


async def test_50_buyers_race_for_one_seat_through_the_whole_system(http, organizer, buyers):
    """SAF-1 end to end: 50 buyers, 1 seat, both API and inventory replicas involved -> exactly 1 HELD."""
    ev = await publish(http, organizer[1], {"A": 1})
    results = await asyncio.gather(*(hold(http, token, ev, "A", 1) for _, token in buyers))
    codes = [r.status_code for r in results]
    assert codes.count(200) == 1 and codes.count(409) == 49, codes


async def test_best_available_gives_distinct_seats(http, organizer, buyers):
    """FR-04 best-available: 20 buyers, 15 seats -> 15 distinct seats held, 5 rejected."""
    ev = await publish(http, organizer[1], {"A": 15})
    results = await asyncio.gather(*(hold(http, token, ev, "A") for _, token in buyers[:20]))
    held = [r.json()["seat_no"] for r in results if r.status_code == 200]
    assert len(held) == 15 and len(set(held)) == 15
    assert sum(r.status_code == 409 for r in results) == 5


async def test_release_frees_seat_and_is_idempotent(http, organizer, buyer, other_buyer):
    """FR-06: release -> CANCELLED and the seat is AVAILABLE; releasing again gives the same answer;
    a stranger cannot release."""
    ev = await publish(http, organizer[1], {"A": 3})
    order = (await hold(http, buyer[1], ev, "A", 3)).json()
    oid = order["order_id"]
    assert (await http.delete(f"/orders/{oid}", headers=auth(other_buyer[1], str(uuid.uuid4())))).status_code == 403
    r = await http.delete(f"/orders/{oid}", headers=auth(buyer[1], str(uuid.uuid4())))
    assert r.status_code == 200 and r.json()["status"] == "CANCELLED"
    seatmap = (await http.get(f"/events/{ev}/seats", params={"section": "A"})).json()
    assert seatmap["seats"][2]["status"] == "AVAILABLE"
    again = await http.delete(f"/orders/{oid}", headers=auth(buyer[1], str(uuid.uuid4())))
    assert again.status_code == 200 and again.json()["status"] == "CANCELLED"
    # the freed seat can be held again by someone else
    assert (await hold(http, other_buyer[1], ev, "A", 3)).status_code == 200


async def test_confirm_is_backlog(http, organizer, buyer):
    ev = await publish(http, organizer[1], {"A": 1})
    oid = (await hold(http, buyer[1], ev, "A", 1)).json()["order_id"]
    r = await http.post(f"/orders/{oid}/confirm", headers=auth(buyer[1], str(uuid.uuid4())))
    assert r.status_code == 501 and r.json()["error"] == "NOT_IMPLEMENTED"


async def test_every_service_reports_health_and_metrics(http):
    """MNT-1 / MNT-4 base: health and metrics endpoints of the services behind NGINX."""
    import httpx
    for host in ("order-service", "inventory-service", "payment-service"):
        async with httpx.AsyncClient(base_url=f"http://{host}:8000", timeout=5) as c:
            h = (await c.get("/health")).json()
            assert h["status"] == "ok" and h["db"] is True and h["broker"] is True, (host, h)
            assert "tr_db_txn_total" in (await c.get("/metrics/")).text
