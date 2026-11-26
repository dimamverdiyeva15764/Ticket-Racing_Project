"""Unit tests – no database, no broker."""
import time
import uuid

import jwt
import pytest
from psycopg import errors as pgerr

from trcommon import idempotency
from trcommon.auth import create_token, decode_token
from trcommon.config import Settings, settings
from trcommon.db import Database, OutcomeUnknown
from trcommon.http import ApiError
from trcommon.topology import QUEUES, queue_arguments

pytestmark = pytest.mark.unit


def test_request_hash_is_order_independent_and_detects_changes():
    """SAF-5 / MC-7: the idempotency hash ignores key order but not values."""
    a = {"event_id": "e", "section": "A", "seat_no": 3, "best_available": False}
    b = {"best_available": False, "seat_no": 3, "section": "A", "event_id": "e"}
    assert idempotency.request_hash(a) == idempotency.request_hash(b)
    assert idempotency.request_hash(a) != idempotency.request_hash({**a, "seat_no": 4})


def test_same_key_different_request_is_refused():
    """SAF-5: the same Idempotency-Key with a different body is refused (422 at the API)."""
    stored = idempotency.StoredKey("create_order", idempotency.request_hash({"x": 1}), uuid.uuid4())
    idempotency.check_same_request(stored, "create_order", idempotency.request_hash({"x": 1}))
    with pytest.raises(idempotency.KeyReused):
        idempotency.check_same_request(stored, "create_order", idempotency.request_hash({"x": 2}))


def test_token_roundtrip_and_30_minute_expiry():
    """SEC-1: tokens are signed (HS256) and expire after 30 minutes."""
    token, ttl = create_token("alice", "buyer")
    claims = jwt.decode(token, settings().jwt_secret, algorithms=["HS256"])
    assert ttl == 1800 and claims["exp"] - claims["iat"] == 1800
    assert decode_token(token).username == "alice"


def test_expired_and_forged_tokens_are_rejected():
    """SEC-1: an expired token gives TOKEN_EXPIRED, a forged one UNAUTHENTICATED."""
    expired = jwt.encode({"sub": "a", "role": "buyer", "exp": int(time.time()) - 1}, settings().jwt_secret, algorithm="HS256")
    with pytest.raises(ApiError) as e:
        decode_token(expired)
    assert e.value.code == "TOKEN_EXPIRED"
    forged = jwt.encode({"sub": "a", "role": "organizer", "exp": int(time.time()) + 60}, "not-the-secret", algorithm="HS256")
    with pytest.raises(ApiError) as e:
        decode_token(forged)
    assert e.value.code == "UNAUTHENTICATED"


def test_every_work_queue_is_quorum_with_dead_lettering():
    """FT-7 base / MC-8: delivery limit 5 and a dead-letter exchange on every work queue."""
    for q in QUEUES:
        args = queue_arguments(q)
        assert args["x-queue-type"] == "quorum"
        assert args["x-delivery-limit"] == 5
        assert args["x-dead-letter-exchange"] == "tr.dlx" and args["x-dead-letter-routing-key"] == q


def test_dsn_lists_all_nodes_with_connect_timeout():
    """FT-2 / FT-3: the driver knows all three nodes, picks one at random and gives up on a dead one after 2 s."""
    s = settings()
    dsn = s.dsn
    assert "host=crdb1,crdb2,crdb3" in dsn and "load_balance_hosts=random" in dsn
    assert f"connect_timeout={s.connect_timeout_s}" in dsn and s.connect_timeout_s == 2
    assert s.statement_timeout_ms == 2000


def test_configuration_comes_from_environment(monkeypatch):
    """MNT-2: timeouts, retry limits and hold time are configuration, not code."""
    monkeypatch.setenv("HOLD_SECONDS", "42")
    monkeypatch.setenv("TXN_MAX_RETRIES", "7")
    settings.cache_clear()
    try:
        s = settings()
        assert isinstance(s, Settings) and s.hold_seconds == 42 and s.txn_max_retries == 7
    finally:
        monkeypatch.delenv("HOLD_SECONDS")
        monkeypatch.delenv("TXN_MAX_RETRIES")
        settings.cache_clear()


class _FakeConn:
    def transaction(self):
        return self

    async def __aenter__(self):
        return self

    async def __aexit__(self, *a):
        return False


class _FakePool:
    def connection(self):
        return _FakeConn()


async def test_ambiguous_commit_becomes_outcome_unknown():
    """LIV-2 / FT-3: SQLSTATE 40003 is never reported as a failure; it becomes OutcomeUnknown."""
    db = Database.__new__(Database)
    db.pool, db.max_retries, db.txn_deadline_s = _FakePool(), 5, 3.0

    async def fn(conn):
        raise pgerr.StatementCompletionUnknown("result is ambiguous")
    with pytest.raises(OutcomeUnknown):
        await db.run_txn(fn, op="unit")


class _CommitFailsConn(_FakeConn):
    """Fake connection whose COMMIT (leaving the transaction block) breaks."""
    async def __aexit__(self, *a):
        import psycopg
        if a[0] is None:
            raise psycopg.OperationalError("server closed the connection unexpectedly")
        return False


class _CommitFailsPool:
    def connection(self):
        return _CommitFailsConn()


async def test_broken_commit_is_not_re_executed():
    """FT-3: a connection that breaks during COMMIT gives OutcomeUnknown – the transaction is NOT run again."""
    db = Database.__new__(Database)
    db.pool, db.max_retries, db.txn_deadline_s = _CommitFailsPool(), 5, 3.0
    calls = {"n": 0}

    async def fn(conn):
        calls["n"] += 1
    with pytest.raises(OutcomeUnknown):
        await db.run_txn(fn, op="unit")
    assert calls["n"] == 1


async def test_connection_broken_before_commit_is_retried():
    """FT-3: a connection that breaks while the work runs (nothing committed) is retried on a fresh connection."""
    import psycopg
    db = Database.__new__(Database)
    db.pool, db.max_retries, db.txn_deadline_s = _FakePool(), 5, 3.0
    calls = {"n": 0}

    async def fn(conn):
        calls["n"] += 1
        if calls["n"] == 1:
            raise psycopg.OperationalError("server closed the connection unexpectedly")
        return "ok"
    assert await db.run_txn(fn, op="unit") == "ok" and calls["n"] == 2


async def test_client_retries_at_most_three_times_with_backoff_and_same_key():
    """FT-3: client policy – at most 3 attempts, exponential backoff with jitter, same request each time."""
    import httpx
    from tools.loadkit import with_retries
    sent, delays = [], []

    async def send():
        sent.append("same-key")
        return httpx.Response(503, json={"error": "SALES_PAUSED"})

    async def fake_sleep(d):
        delays.append(d)
    r = await with_retries(send, attempts=3, base_delay=0.2, sleep=fake_sleep)
    assert r.status_code == 503 and len(sent) == 3 and len(delays) == 2
    assert 0.1 <= delays[0] <= 0.3 and 0.2 <= delays[1] <= 0.6        # 0.2 s then 0.4 s, +/- 50 % jitter

    async def ok():
        sent.append("x")
        return httpx.Response(200, json={"order_id": "o", "status": "HELD"})
    sent.clear()
    assert (await with_retries(ok, sleep=fake_sleep)).status_code == 200 and len(sent) == 1
