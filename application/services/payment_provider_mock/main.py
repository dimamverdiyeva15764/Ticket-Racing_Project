"""Payment provider mock (uvicorn payment_provider_mock.main:app, port 9000).

Represents an external provider so that delays and failures can be injected in experiments.
Contract (docs/design/SAGA.md, contracts/MESSAGES.md):
  POST /payments/authorize {payment_key, amount_cents, payment_method?} -> {status: AUTHORISED | DECLINED}
       idempotent: the same key always returns the first result; a voided key returns DECLINED.
       payment_method is a test token: pm_card_declined is always DECLINED (like a provider's test card).
  GET  /payments/{key}                                -> {status: AUTHORISED | DECLINED | VOIDED | NOT_FOUND}
  POST /payments/{key}/void                           -> {status: VOIDED}  (idempotent, final)
  POST /admin/mode {delay_ms, fail_rate, decline_rate, late_success}; GET /admin/mode
State is in memory: do not restart the mock during an experiment.
Called only by payment-service (payment step of the purchase Saga, FR-05)."""
from __future__ import annotations

import asyncio
import random

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

app = FastAPI(title="payment-provider-mock", version="0.2.0")
_payments: dict[str, str] = {}
DECLINING_TEST_METHODS = {"pm_card_declined"}
_mode = {"delay_ms": 0, "fail_rate": 0.0, "decline_rate": 0.0, "late_success": False}


class Authorize(BaseModel):
    payment_key: str
    amount_cents: int = Field(ge=0)
    payment_method: str | None = None


class Mode(BaseModel):
    delay_ms: int = Field(default=0, ge=0, le=60000)
    fail_rate: float = Field(default=0.0, ge=0, le=1)
    decline_rate: float = Field(default=0.0, ge=0, le=1)
    late_success: bool = False


@app.get("/health")
async def health():
    return {"status": "ok", "service": "payment-provider-mock"}


@app.post("/payments/authorize")
async def authorize(req: Authorize):
    if _payments.get(req.payment_key) == "VOIDED":
        return {"status": "DECLINED"}
    if req.payment_key not in _payments:
        if random.random() < _mode["fail_rate"]:
            raise HTTPException(503, "provider failure (injected)")
        declined = req.payment_method in DECLINING_TEST_METHODS or random.random() < _mode["decline_rate"]
        _payments[req.payment_key] = "DECLINED" if declined else "AUTHORISED"
    if _mode["delay_ms"]:
        # late_success: the result is already recorded, only the answer is late (exceeds client timeouts).
        await asyncio.sleep(_mode["delay_ms"] / 1000)
    return {"status": _payments[req.payment_key]}


@app.get("/payments/{key}")
async def status(key: str):
    return {"status": _payments.get(key, "NOT_FOUND")}


@app.post("/payments/{key}/void")
async def void(key: str):
    _payments[key] = "VOIDED"
    return {"status": "VOIDED"}


@app.post("/admin/mode")
async def set_mode(mode: Mode):
    _mode.update(mode.model_dump())
    return _mode


@app.get("/admin/mode")
async def get_mode():
    return _mode
