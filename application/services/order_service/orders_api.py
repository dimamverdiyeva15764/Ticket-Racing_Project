"""Order endpoints: hold (FR-04), status, release (FR-06). Confirm (FR-05) is backlog."""
from __future__ import annotations

import logging
import re
import uuid

from fastapi import APIRouter, Depends, Header
from fastapi.responses import JSONResponse
from psycopg import errors as pgerr
from pydantic import BaseModel, Field, model_validator

from trcommon import idempotency
from trcommon.auth import User, require
from trcommon.db import Database, OutcomeUnknown
from trcommon.http import ApiError, error_body
from trcommon.metrics import IDEMPOTENT_REPLAYS
from trcommon.outbox import OutboxRelay

from .saga import Orchestrator
from .waiters import Waiters, read_order, wait_for_order

log = logging.getLogger(__name__)
PUBLIC_FIELDS = ("order_id", "status", "event_id", "section", "seat_no", "expires_at", "reason")


class OrderIn(BaseModel):
    event_id: uuid.UUID
    section: str = Field(pattern=r"^[A-Za-z0-9_-]{1,16}$")
    seat_no: int | None = Field(default=None, ge=1, le=50)
    best_available: bool = False

    @model_validator(mode="after")
    def one_choice(self):
        if (self.seat_no is None) == (not self.best_available):
            raise ValueError("give either seat_no or best_available=true (not both)")
        return self


def idempotency_key(key: str | None = Header(default=None, alias="Idempotency-Key")) -> uuid.UUID:
    try:
        return uuid.UUID(key or "")
    except ValueError as exc:
        raise ApiError(400, "IDEMPOTENCY_KEY_MISSING", "Idempotency-Key header (UUID) is required") from exc


def public(order: dict) -> dict:
    return {k: order[k] for k in PUBLIC_FIELDS}


def build_router(db: Database, relay: OutboxRelay, orch: Orchestrator, waiters: Waiters, settings) -> APIRouter:
    router = APIRouter()

    @router.post("/orders")
    async def create_order(req: OrderIn, user: User = Depends(require("buyer")), key: uuid.UUID = Depends(idempotency_key)):
        req_hash = idempotency.request_hash(req.model_dump(mode="json"))

        async def txn(conn):
            stored = await idempotency.lookup(conn, user.username, key)
            if stored:
                idempotency.check_same_request(stored, "create_order", req_hash)
                return stored.order_id, False
            order_id = uuid.uuid4()
            await idempotency.remember(conn, user.username, key, "create_order", req_hash, order_id)
            await orch.start(conn, order_id=order_id, username=user.username, event_id=req.event_id,
                             section=req.section, seat_no=req.seat_no, best_available=req.best_available)
            return order_id, True

        try:
            order_id, created = await db.run_txn(txn, op="create_order")
        except idempotency.KeyReused as exc:
            raise ApiError(422, "IDEMPOTENCY_KEY_REUSED", str(exc)) from exc
        except pgerr.UniqueViolation:
            # Two identical requests arrived at the same moment (e.g. on both replicas); the other one won.
            order_id, created = await db.run_txn(lambda c: _existing(c, user.username, key, req_hash), op="create_order_replay")
        except OutcomeUnknown:
            return JSONResponse(status_code=202, content={"order_id": None, "status": "PENDING",
                                "reason": "outcome unknown – retry with the same Idempotency-Key"})
        if created:
            relay.wake()
        else:
            IDEMPOTENT_REPLAYS.inc()

        order = await wait_for_order(db, waiters, order_id, until={"HELD", "REJECTED", "CANCELLED", "EXPIRED",
                                                                   "CONFIRMED", "UNDER_REVIEW"},
                                     timeout=settings.order_wait_seconds)
        if order["status"] == "REJECTED":
            return JSONResponse(status_code=409, content=error_body(
                "SEAT_UNAVAILABLE", f"order {order['order_id']} rejected: {order['reason']}"))
        return JSONResponse(status_code=202 if order["status"] == "PENDING" else 200, content=public(order))

    @router.get("/orders/{order_id}")
    async def get_order(order_id: uuid.UUID, user: User = Depends(require("buyer"))):
        order = await read_order(db, order_id)
        if order is None:
            raise ApiError(404, "NOT_FOUND", "unknown order")
        if order["username"] != user.username:
            raise ApiError(403, "FORBIDDEN", "not your order")
        return public(order)

    @router.delete("/orders/{order_id}")
    async def release_order(order_id: uuid.UUID, user: User = Depends(require("buyer")),
                            _key: uuid.UUID = Depends(idempotency_key)):
        order = await read_order(db, order_id)
        if order is None:
            raise ApiError(404, "NOT_FOUND", "unknown order")
        if order["username"] != user.username:
            raise ApiError(403, "FORBIDDEN", "not your order")
        if order["status"] == "CANCELLED":
            return public(order)                           # repeating a release gives the same answer
        if order["status"] != "HELD":
            raise ApiError(409, "NOT_RELEASABLE", f"order is {order['status']}")
        state = await db.run_txn(lambda c: orch.request_release(c, order_id), op="release_order")
        if state not in ("RELEASING", "CANCELLED"):
            raise ApiError(409, "NOT_RELEASABLE", f"saga is {state}")
        relay.wake()
        order = await wait_for_order(db, waiters, order_id, until={"CANCELLED", "UNDER_REVIEW"},
                                     timeout=settings.order_wait_seconds)
        return JSONResponse(status_code=200 if order["status"] == "CANCELLED" else 202, content=public(order))

    @router.post("/orders/{order_id}/confirm")
    async def confirm_order(order_id: uuid.UUID, user: User = Depends(require("buyer"))):
        raise ApiError(501, "NOT_IMPLEMENTED", "payment and confirmation (FR-05) are not part of the Phase 2 baseline")

    return router


async def _existing(conn, username, key, req_hash):
    stored = await idempotency.lookup(conn, username, key)
    if stored is None:                                     # should not happen after a unique violation
        raise ApiError(500, "INTERNAL_ERROR", "idempotency record vanished")
    idempotency.check_same_request(stored, "create_order", req_hash)
    return stored.order_id, False
