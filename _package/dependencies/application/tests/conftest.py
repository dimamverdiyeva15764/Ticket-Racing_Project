"""Shared test fixtures.

The tests run inside the `tests` container on the Docker network:
    docker compose --profile tools run --rm tests pytest -q
* e2e tests talk to the running system through NGINX (TICKETRACE_URL, default http://nginx);
* integration tests use the real CockroachDB cluster and RabbitMQ, but an ISOLATED database
  `tests_db` (same schema as inventory_db) so they never disturb the running services.
"""
from __future__ import annotations

import asyncio
import os
import uuid
from pathlib import Path

import httpx
import psycopg
import pytest

from trcommon.amqp import Amqp
from trcommon.config import settings
from trcommon.db import Database

BASE_URL = os.environ.get("TICKETRACE_URL", "http://nginx")
PASSWORD = "test-password-1"
MIGRATIONS = Path("/app/database/migrations")


def dsn(db: str) -> str:
    hosts = os.environ.get("DB_HOSTS", "crdb1,crdb2,crdb3").split(",")
    ports = ",".join("26257" for _ in hosts)
    return f"host={','.join(hosts)} port={ports} dbname={db} user=root sslmode=disable connect_timeout=2"


def make_db(name: str, **kw) -> Database:
    return Database(dsn(name), statement_timeout_ms=kw.get("timeout_ms", 5000), min_size=1,
                    max_size=kw.get("max_size", 20), max_retries=kw.get("max_retries", 5))


# ------------------------------------------------------------------ databases
@pytest.fixture(scope="session")
async def tests_db():
    """Isolated database with the inventory schema (seats, sections, events, outbox, inbox) + a scratch table."""
    with psycopg.connect(dsn("defaultdb"), autocommit=True) as conn:
        conn.execute("CREATE DATABASE IF NOT EXISTS tests_db")
    with psycopg.connect(dsn("tests_db"), autocommit=True) as conn:
        conn.execute((MIGRATIONS / "inventory" / "001_init.sql").read_text())
        conn.execute("CREATE TABLE IF NOT EXISTS scratch (k STRING PRIMARY KEY, v INT8 NOT NULL)")
    db = make_db("tests_db", max_size=40)
    await db.open()
    yield db
    await db.close()


@pytest.fixture(scope="session")
async def inventory_db():
    db = make_db("inventory_db")
    await db.open()
    yield db
    await db.close()


@pytest.fixture(scope="session")
async def orders_db():
    db = make_db("orders_db")
    await db.open()
    yield db
    await db.close()


# ------------------------------------------------------------------ broker
@pytest.fixture(scope="session")
async def amqp():
    a = Amqp(settings().amqp_url, "tests", prefetch=10)
    await a.connect()
    yield a
    await a.close()


# ------------------------------------------------------------------ HTTP + users
@pytest.fixture(scope="session")
async def http():
    async with httpx.AsyncClient(base_url=BASE_URL, timeout=30) as client:
        yield client


async def new_user(http: httpx.AsyncClient, role: str, prefix: str = "t") -> tuple[str, str]:
    name = f"{prefix}_{uuid.uuid4().hex[:12]}"
    r = await http.post("/auth/register", json={"username": name, "password": PASSWORD, "role": role})
    assert r.status_code == 201, r.text
    r = await http.post("/auth/login", json={"username": name, "password": PASSWORD})
    assert r.status_code == 200, r.text
    return name, r.json()["access_token"]


def auth(token: str, key: str | None = None) -> dict:
    headers = {"Authorization": f"Bearer {token}"}
    if key:
        headers["Idempotency-Key"] = key
    return headers


@pytest.fixture(scope="session")
async def organizer(http):
    return await new_user(http, "organizer", "org")


@pytest.fixture(scope="session")
async def buyer(http):
    return await new_user(http, "buyer", "buy")


@pytest.fixture(scope="session")
async def other_buyer(http):
    return await new_user(http, "buyer", "buy")


@pytest.fixture(scope="session")
async def buyers(http):
    """50 buyers registered concurrently (used by the concurrency tests)."""
    return await asyncio.gather(*(new_user(http, "buyer", "crowd") for _ in range(50)))


async def publish(http, token: str, sections: dict[str, int], name: str = "Test Event") -> str:
    r = await http.post("/events", headers=auth(token), json={
        "name": name, "venue": "ADA Hall", "starts_at": "2027-01-15T19:00:00Z", "sale_opens_at": "2026-11-01T00:00:00Z",
        "sections": [{"section": s, "seat_count": n, "price_cents": 1000} for s, n in sections.items()]})
    assert r.status_code == 201, r.text
    return r.json()["event_id"]


async def hold(http, token: str, event_id: str, section: str, seat_no: int | None = None, key: str | None = None):
    body = {"event_id": event_id, "section": section}
    body.update({"seat_no": seat_no} if seat_no else {"best_available": True})
    return await http.post("/orders", headers=auth(token, key or str(uuid.uuid4())), json=body)
