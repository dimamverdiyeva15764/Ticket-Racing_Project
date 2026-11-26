"""Service runtime: the start-up / shutdown sequence shared by all services.

start(): JSON logging -> database pool -> RabbitMQ (+ topology) -> outbox relay -> consumers ->
background loops. Background loops are supervised: if one raises, it is logged and restarted, so a
transient failure never silently stops e.g. the Saga recovery loop."""
from __future__ import annotations

import asyncio
import logging
from typing import Awaitable, Callable

from fastapi import APIRouter
from fastapi.responses import JSONResponse

from .amqp import Amqp
from .config import settings
from .consumer import Handler, MessageConsumer
from .db import make_database
from .log import setup_logging
from .outbox import OutboxRelay

log = logging.getLogger(__name__)


class Runtime:
    def __init__(self, *, use_broker: bool = True):
        self.settings = s = settings()
        setup_logging(s.service_name, s.instance, s.log_level)
        self.db = make_database(s)
        self.use_broker = use_broker
        self.amqp = Amqp(s.amqp_url, f"{s.service_name}@{s.instance}", s.consumer_prefetch)
        self.relay = OutboxRelay(self.db, self.amqp, poll_ms=s.outbox_poll_ms)
        self._tasks: list[asyncio.Task] = []

    async def start(self, *, consumers: list[tuple[str, Handler]] = (),
                    loops: list[tuple[str, Callable[[], Awaitable[None]]]] = ()) -> None:
        await self.db.open()
        log.info("database pool open", extra={"dsn_hosts": self.settings.db_hosts, "db": self.settings.db_name})
        if self.use_broker:
            await self.amqp.connect()
            self._tasks.append(asyncio.create_task(self._supervise("outbox-relay", self.relay.run)))
            for queue, handler in consumers:
                consumer = MessageConsumer(self.db, self.amqp, self.relay, queue=queue,
                                           consumer_name=f"{self.settings.service_name}:{queue}", handler=handler)
                await consumer.start()
        for name, loop in loops:
            self._tasks.append(asyncio.create_task(self._supervise(name, loop)))
        log.info("service started")

    async def stop(self) -> None:
        self.relay.stop()
        for task in self._tasks:
            task.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)
        if self.use_broker:
            await self.amqp.close()
        await self.db.close()

    async def _supervise(self, name: str, fn: Callable[[], Awaitable[None]]) -> None:
        while True:
            try:
                await fn()
                return
            except asyncio.CancelledError:
                raise
            except Exception:
                log.exception("background task crashed – restarting in 1 s", extra={"task": name})
                await asyncio.sleep(1)

    def health_router(self) -> APIRouter:
        router = APIRouter()

        @router.get("/health")
        async def health():
            db_ok = await self.db.ping()
            broker_ok = self.amqp.connected if self.use_broker else None
            ok = db_ok and (broker_ok is not False)
            body = {"status": "ok" if ok else "degraded", "service": self.settings.service_name,
                    "instance": self.settings.instance, "db": db_ok, "broker": broker_ok}
            return JSONResponse(status_code=200 if ok else 503, content=body)

        return router
