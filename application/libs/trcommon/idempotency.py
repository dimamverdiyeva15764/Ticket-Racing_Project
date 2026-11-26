"""Client idempotency keys (AD-06, SAF-5, MC-7).

The client sends `Idempotency-Key: <uuid>` and reuses it when it retries. The key is stored in the
same transaction that creates the order. A repeated request finds the stored row and gets the same
order back; the same key with a different request body is refused (422)."""
from __future__ import annotations

import hashlib
import json
import uuid
from dataclasses import dataclass


class KeyReused(Exception):
    """Same Idempotency-Key, different request – the client made a mistake."""


@dataclass
class StoredKey:
    operation: str
    request_hash: str
    order_id: uuid.UUID


def request_hash(payload: dict) -> str:
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(canonical.encode()).hexdigest()


async def lookup(conn, username: str, key: uuid.UUID) -> StoredKey | None:
    cur = await conn.execute(
        "SELECT operation, request_hash, order_id FROM idempotency_keys WHERE username = %s AND idem_key = %s",
        (username, key),
    )
    row = await cur.fetchone()
    return StoredKey(*row) if row else None


async def remember(conn, username: str, key: uuid.UUID, operation: str, req_hash: str, order_id: uuid.UUID) -> None:
    await conn.execute(
        "INSERT INTO idempotency_keys (username, idem_key, operation, request_hash, order_id) VALUES (%s, %s, %s, %s, %s)",
        (username, key, operation, req_hash, order_id),
    )


def check_same_request(stored: StoredKey, operation: str, req_hash: str) -> None:
    if stored.operation != operation or stored.request_hash != req_hash:
        raise KeyReused("Idempotency-Key was already used for a different request")
