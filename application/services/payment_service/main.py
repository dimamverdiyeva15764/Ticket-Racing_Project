"""payment-service entry point (uvicorn payment_service.main:app).

Baseline behaviour: consumes payment.commands and answers every command with CommandRejected
NOT_IMPLEMENTED (through the outbox), so a Saga never waits for a payment step that does not exist
yet. The real AuthorisePayment / VoidPayment handlers are backlog (FR-05)."""
from contextlib import asynccontextmanager

from fastapi import FastAPI

from trcommon import http, outbox
from trcommon.runtime import Runtime

rt = Runtime()


async def handle_command(conn, msg_type: str, body: dict, message):
    base = {k: body.get(k) for k in ("saga_id", "step", "attempt", "order_id")}
    await outbox.enqueue(
        conn, message_id=f"{message.message_id}:reply", exchange="tr.replies", routing_key="order",
        msg_type="CommandRejected", body={**base, "reason": "NOT_IMPLEMENTED"},
        correlation_id=body.get("saga_id"), headers={"x-request-id": (message.headers or {}).get("x-request-id")})
    return None


@asynccontextmanager
async def lifespan(_: FastAPI):
    await rt.start(consumers=[("payment.commands", handle_command)])
    yield
    await rt.stop()


app = FastAPI(title="payment-service", version="0.2.0", lifespan=lifespan)
http.install(app)
app.include_router(rt.health_router())
