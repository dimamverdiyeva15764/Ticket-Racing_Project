"""order-service entry point (uvicorn order_service.main:app)."""
import asyncio
import logging
from contextlib import asynccontextmanager

import aio_pika
from fastapi import FastAPI

from trcommon import http
from trcommon.runtime import Runtime

from . import auth_api, orders_api
from .saga import Orchestrator
from .waiters import Waiters

rt = Runtime()
waiters = Waiters()
orchestrator = Orchestrator(rt.db, rt.relay, waiters, rt.settings)
log = logging.getLogger("order_service")
_pending: set[asyncio.Task] = set()


def broadcast_order_changed(order_id: str) -> None:
    """After a Saga transition commits: wake local waiters now and tell the other replicas."""
    waiters.notify(order_id)

    async def send():
        try:
            await rt.amqp.publish("tr.notify", "", order_id.encode(), message_id=f"notify:{order_id}",
                                  msg_type="OrderChanged")
        except Exception as exc:                       # only a hint: the waiter's poll still finds the result
            log.debug("notify broadcast failed", extra={"error": str(exc)})
    task = asyncio.create_task(send())
    _pending.add(task)
    task.add_done_callback(_pending.discard)


async def listen_for_notifications() -> None:
    channel = await rt.amqp.connection.channel()
    queue = await channel.declare_queue(exclusive=True)          # this replica only, deleted on disconnect
    await queue.bind("tr.notify")

    async def on_hint(message: aio_pika.abc.AbstractIncomingMessage):
        waiters.notify(message.body.decode())
        await message.ack()
    await queue.consume(on_hint)


orchestrator.on_order_changed = broadcast_order_changed


@asynccontextmanager
async def lifespan(_: FastAPI):
    await rt.start(
        consumers=[("order.saga-replies", orchestrator.handle_message),
                   ("order.saga-events", orchestrator.handle_message)],
        loops=[("saga-recovery", orchestrator.recovery_loop)],
    )
    await listen_for_notifications()
    yield
    await rt.stop()


app = FastAPI(title="order-service", version="0.2.0", lifespan=lifespan)
http.install(app)
app.include_router(rt.health_router())
app.include_router(auth_api.build_router(rt.db))
app.include_router(orders_api.build_router(rt.db, rt.relay, orchestrator, waiters, rt.settings))
