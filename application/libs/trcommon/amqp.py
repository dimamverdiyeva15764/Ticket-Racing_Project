"""RabbitMQ connection with confirmed publishing (FT-6).

publish() returns only after the broker has confirmed that it stored the persistent message.
If the broker is down it raises; the outbox relay keeps the row and tries again later."""
from __future__ import annotations

import logging

import aio_pika

from .topology import EXCHANGES, declare_topology

log = logging.getLogger(__name__)


class Amqp:
    def __init__(self, url: str, service: str, prefetch: int):
        self.url = url
        self.service = service
        self.prefetch = prefetch
        self.connection: aio_pika.abc.AbstractRobustConnection | None = None
        self._publish_channel = None
        self._exchanges: dict = {}

    async def connect(self) -> None:
        # connect_robust reconnects automatically and restores channels and consumers.
        self.connection = await aio_pika.connect_robust(self.url, client_properties={"connection_name": self.service})
        self._publish_channel = await self.connection.channel(publisher_confirms=True, on_return_raises=True)
        await declare_topology(self._publish_channel)
        for name in EXCHANGES:
            self._exchanges[name] = await self._publish_channel.get_exchange(name, ensure=False)
        log.info("connected to RabbitMQ")

    async def close(self) -> None:
        if self.connection:
            await self.connection.close()

    @property
    def connected(self) -> bool:
        return bool(self.connection) and not self.connection.is_closed

    async def publish(self, exchange: str, routing_key: str, body: bytes, *, message_id: str, msg_type: str,
                      correlation_id: str | None = None, headers: dict | None = None) -> None:
        message = aio_pika.Message(
            body=body,
            content_type="application/json",
            delivery_mode=aio_pika.DeliveryMode.PERSISTENT,
            message_id=message_id,
            correlation_id=correlation_id,
            type=msg_type,
            headers=headers or {},
        )
        # mandatory=True + on_return_raises: an unroutable message raises instead of being dropped.
        await self._exchanges[exchange].publish(message, routing_key=routing_key, mandatory=True)

    async def consumer_channel(self):
        channel = await self.connection.channel()
        await channel.set_qos(prefetch_count=self.prefetch)
        return channel
