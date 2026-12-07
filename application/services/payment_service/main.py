"""payment-service entry point (uvicorn payment_service.main:app).

Consumes payment.commands (AuthorisePayment, VoidPayment) for the purchase Saga (FR-05) and is the
only client of the external payment provider. HTTP: GET /payments lists the caller's own payments."""
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI

from trcommon import http
from trcommon.auth import User, require
from trcommon.runtime import Runtime

from .payments import PaymentHandler, list_payments
from .provider import PaymentProvider

rt = Runtime()
provider = PaymentProvider()
handler = PaymentHandler(rt.db, rt.relay, provider)


@asynccontextmanager
async def lifespan(_: FastAPI):
    await provider.open()
    try:
        await rt.start(consumers=[("payment.commands", handler.handle_command)])
        yield
    finally:
        await handler.stop()            # no new provider calls from here on (late deliveries are dropped)
        await rt.stop()
        await provider.close()


app = FastAPI(title="payment-service", version="0.3.0", lifespan=lifespan)
http.install(app)
app.include_router(rt.health_router())


@app.get("/payments")
async def my_payments(user: User = Depends(require("buyer"))):
    return await list_payments(rt.db, user.username)
