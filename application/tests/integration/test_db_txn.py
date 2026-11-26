"""run_txn against the real CockroachDB cluster (tests_db)."""
import asyncio
import uuid

import pytest
from prometheus_client import REGISTRY

from trcommon.db import DatabaseUnavailable

pytestmark = pytest.mark.integration


def retries(op: str) -> float:
    return REGISTRY.get_sample_value("tr_db_txn_retries_total", {"op": op}) or 0.0


async def test_conflicting_transactions_are_retried_and_no_update_is_lost(tests_db):
    """ACID isolation: 20 concurrent read-modify-write transactions on ONE row. CockroachDB restarts
    the losers with 40001, run_txn retries them, and the final value proves no update was lost."""
    key = str(uuid.uuid4())
    await tests_db.run_txn(lambda c: c.execute("INSERT INTO scratch (k, v) VALUES (%s, 0)", (key,)), op="it_setup")
    before = retries("it_counter")

    async def increment(conn):
        cur = await conn.execute("SELECT v FROM scratch WHERE k = %s", (key,))
        (v,) = await cur.fetchone()
        await asyncio.sleep(0.01)                      # widen the race window
        await conn.execute("UPDATE scratch SET v = %s WHERE k = %s", (v + 1, key))

    tests_db.max_retries = 50
    try:
        await asyncio.gather(*(tests_db.run_txn(increment, op="it_counter") for _ in range(20)))
    finally:
        tests_db.max_retries = 5

    async def read(conn):
        cur = await conn.execute("SELECT v FROM scratch WHERE k = %s", (key,))
        return (await cur.fetchone())[0]
    assert await tests_db.run_txn(read, op="it_read") == 20
    assert retries("it_counter") > before, "expected at least one 40001 restart"


async def test_failed_transaction_leaves_no_partial_changes(tests_db):
    """ACID atomicity: an error after the first statement rolls back everything."""
    key = str(uuid.uuid4())

    async def two_writes(conn):
        await conn.execute("INSERT INTO scratch (k, v) VALUES (%s, 1)", (key,))
        raise RuntimeError("injected failure inside the transaction")

    with pytest.raises(RuntimeError):
        await tests_db.run_txn(two_writes, op="it_atomic")

    async def count(conn):
        cur = await conn.execute("SELECT count(*) FROM scratch WHERE k = %s", (key,))
        return (await cur.fetchone())[0]
    assert await tests_db.run_txn(count, op="it_read") == 0


async def test_statement_timeout_fails_fast_as_database_unavailable(tests_db):
    """FT-3 / LIV-2: a statement that exceeds the timeout is cancelled and reported as unavailable."""
    async def slow(conn):
        await conn.execute("SET LOCAL statement_timeout = '200ms'")
        await conn.execute("SELECT pg_sleep(2)")

    loop = asyncio.get_running_loop()
    t0 = loop.time()
    with pytest.raises(DatabaseUnavailable):
        await tests_db.run_txn(slow, op="it_timeout")
    assert loop.time() - t0 < 1.5
