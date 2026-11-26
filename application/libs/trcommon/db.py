"""CockroachDB access: one connection pool per service and run_txn().

run_txn(fn) executes fn(conn) inside ONE serializable transaction and handles the three
situations every CockroachDB client must handle (AD-09):

  * SQLSTATE 40001 "restart transaction"  -> the whole fn is retried (bounded, backoff + jitter).
    This is normal under contention: two buyers wrote the same seat; one must re-run.
  * SQLSTATE 40003 "result is ambiguous"   -> raise OutcomeUnknown. The commit may or may not have
    happened; the caller must read by its idempotency key before deciding (LIV-2, FT-3).
  * timeouts / connection failures         -> raise DatabaseUnavailable (e.g. no quorum, FT-1).

RULE: fn must not do anything irreversible outside the database (no HTTP calls, no publishing),
because it can run more than once. Messages are written to the outbox table instead.
"""
from __future__ import annotations

import asyncio
import logging
import random
import time
from typing import Awaitable, Callable, TypeVar

import psycopg
from psycopg import errors as pgerr
from psycopg_pool import AsyncConnectionPool, PoolTimeout

from .metrics import TXN_RETRIES, TXN_SECONDS, TXN_TOTAL

log = logging.getLogger(__name__)
T = TypeVar("T")


class DatabaseUnavailable(Exception):
    """The database could not be reached or did not answer in time. Nothing was committed
    (or – for a commit that lost its connection – the operation is idempotent and can be retried)."""


class RetriesExhausted(DatabaseUnavailable):
    """Still conflicting after TXN_MAX_RETRIES restarts."""


class OutcomeUnknown(Exception):
    """SQLSTATE 40003: the commit may or may not have been applied."""


class Database:
    def __init__(self, dsn: str, *, statement_timeout_ms: int, min_size: int, max_size: int, max_retries: int):
        self.max_retries = max_retries
        self.txn_deadline_s = statement_timeout_ms / 1000 + 1.0

        async def configure(conn: psycopg.AsyncConnection) -> None:
            # autocommit=True: transactions are opened explicitly by conn.transaction() in run_txn.
            await conn.set_autocommit(True)
            await conn.execute(f"SET statement_timeout = '{int(statement_timeout_ms)}ms'")

        self.pool = AsyncConnectionPool(
            dsn, min_size=min_size, max_size=max_size, open=False, configure=configure,
            check=AsyncConnectionPool.check_connection, timeout=5, name="ticketrace",
        )

    async def open(self) -> None:
        await self.pool.open(wait=True, timeout=60)

    async def close(self) -> None:
        await self.pool.close()

    async def run_txn(self, fn: Callable[[psycopg.AsyncConnection], Awaitable[T]], *, op: str = "txn") -> T:
        attempt = 0
        started = time.perf_counter()
        while True:
            attempt += 1
            state = {"committing": False}
            try:
                async def attempt_once():
                    async with self.pool.connection() as conn:
                        async with conn.transaction():
                            res = await fn(conn)
                            state["committing"] = True     # fn is done; leaving this block sends COMMIT
                    return res
                # Client-side deadline: the server-side statement timeout cannot fire if the node we are
                # connected to is unreachable (network partition) - then the call would hang. Cancelling
                # leaves the connection in ACTIVE state, so the pool discards it.
                result = await asyncio.wait_for(attempt_once(), timeout=self.txn_deadline_s)
                committing = state["committing"]
                TXN_TOTAL.labels(op, "committed").inc()
                TXN_SECONDS.labels(op).observe(time.perf_counter() - started)
                return result
            except pgerr.SerializationFailure as exc:                       # 40001
                TXN_RETRIES.labels(op).inc()
                if attempt > self.max_retries:
                    TXN_TOTAL.labels(op, "retries_exhausted").inc()
                    raise RetriesExhausted(f"{op}: still conflicting after {attempt - 1} retries") from exc
                await asyncio.sleep(min(0.4, 0.005 * 2 ** attempt) * random.uniform(0.5, 1.5))
            except pgerr.StatementCompletionUnknown as exc:                  # 40003
                TXN_TOTAL.labels(op, "outcome_unknown").inc()
                log.warning("ambiguous commit", extra={"op": op})
                raise OutcomeUnknown(op) from exc
            except (pgerr.QueryCanceled, PoolTimeout) as exc:                 # 57014 statement timeout, pool empty
                TXN_TOTAL.labels(op, "unavailable").inc()
                raise DatabaseUnavailable(f"{op}: {type(exc).__name__}: {exc}") from exc
            except asyncio.TimeoutError as exc:                               # no answer at all (unreachable node)
                if state["committing"]:
                    TXN_TOTAL.labels(op, "outcome_unknown").inc()
                    raise OutcomeUnknown(op) from exc
                if attempt <= 2:
                    TXN_RETRIES.labels(op).inc()
                    continue
                TXN_TOTAL.labels(op, "unavailable").inc()
                raise DatabaseUnavailable(f"{op}: no answer within {self.txn_deadline_s} s") from exc
            except psycopg.OperationalError as exc:                           # connection broken (e.g. node crashed)
                committing = state["committing"]
                if committing:
                    # The connection broke while COMMIT was in flight: it may or may not have been applied.
                    # Never re-execute before the outcome is resolved (FT-3) – report it as unknown instead.
                    TXN_TOTAL.labels(op, "outcome_unknown").inc()
                    raise OutcomeUnknown(op) from exc
                # Broken before COMMIT: nothing was committed, so retry on a fresh connection (possibly
                # another node; the pool discards the broken one).
                if attempt <= 2:
                    TXN_RETRIES.labels(op).inc()
                    await asyncio.sleep(0.05 * attempt)
                    continue
                TXN_TOTAL.labels(op, "unavailable").inc()
                raise DatabaseUnavailable(f"{op}: {type(exc).__name__}: {exc}") from exc

    async def ping(self) -> bool:
        try:
            async def q(conn):
                await conn.execute("SELECT 1")
            await self.run_txn(q, op="ping")
            return True
        except Exception:
            return False


def make_database(settings) -> Database:
    return Database(
        settings.dsn,
        statement_timeout_ms=settings.statement_timeout_ms,
        min_size=settings.pool_min,
        max_size=settings.pool_max,
        max_retries=settings.txn_max_retries,
    )
