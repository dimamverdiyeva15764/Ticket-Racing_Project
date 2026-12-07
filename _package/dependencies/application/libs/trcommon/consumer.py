"""Message consumer: inbox + handler + outbox replies in one transaction, ack after commit.

For every delivery:
  1. run_txn: insert message_id into the inbox (duplicate -> skip), run the handler, which changes
     business data and writes replies/events to the outbox – all in ONE transaction;
  2. after commit: wake the outbox relay, run any after-commit callback, then ACK the message.

Failure behaviour:
  * database unavailable / outcome unknown -> NACK with requeue; the broker redelivers. Safe because
    a redelivery of an already-committed message is skipped by the inbox.
  * unexpected handler error -> NACK with requeue; after 5 deliveries RabbitMQ dead-letters the
    message to <queue>.dlq (x-delivery-limit). Delayed retry queues and replay are backlog (FR-10).
  * body is not JSON / PermanentError -> reject without requeue -> straight to the DLQ.
"""
from __future__ import annotations

import asyncio
import json
import logging
from typing import Awaitable, Callable

from .amqp import Amqp
from .crash import crash_point
from .db import Database, DatabaseUnavailable, OutcomeUnknown
from .inbox import first_delivery
from .log import request_id_var
from .metrics import INBOX_DUPLICATES, MESSAGES_CONSUMED
from .outbox import OutboxRelay

log = logging.getLogger(__name__)

# handler(conn, msg_type, body, message) -> optional callable to run after commit
Handler = Callable[..., Awaitable[Callable[[], None] | None]]


class PermanentError(Exception):
    """The message can never succeed (invalid content). It goes to the DLQ without retries."""


class MessageConsumer:
    def __init__(self, db: Database, amqp: Amqp, relay: OutboxRelay, *, queue: str, consumer_name: str, handler: Handler):
        self.db = db
        self.amqp = amqp
        self.relay = relay
        self.queue = queue
        self.name = consumer_name
        self.handler = handler

    async def start(self) -> None:
        channel = await self.amqp.consumer_channel()
        queue = await channel.get_queue(self.queue, ensure=True)
        await queue.consume(self._on_message, no_ack=False)
        log.info("consuming", extra={"queue": self.queue})

    async def _on_message(self, message) -> None:
        msg_type = message.type or "unknown"
        message_id = message.message_id
        token = request_id_var.set((message.headers or {}).get("x-request-id"))
        try:
            if not message_id:
                raise PermanentError("message without message_id")
            try:
                body = json.loads(message.body)
            except ValueError as exc:
                raise PermanentError("body is not JSON") from exc

            state = {"duplicate": False, "after_commit": None}

            async def work(conn):
                state["duplicate"] = False
                state["after_commit"] = None
                if not await first_delivery(conn, message_id, self.name, msg_type):
                    state["duplicate"] = True
                    return
                state["after_commit"] = await self.handler(conn, msg_type, body, message)

            await self.db.run_txn(work, op=f"consume:{msg_type}")
            crash_point("after_commit_before_ack")
            if state["duplicate"]:
                INBOX_DUPLICATES.labels(self.queue).inc()
                log.info("duplicate delivery skipped by inbox", extra={"message_id": message_id, "type": msg_type})
            self.relay.wake()
            if state["after_commit"]:
                state["after_commit"]()
            await message.ack()
            MESSAGES_CONSUMED.labels(self.queue, msg_type, "duplicate" if state["duplicate"] else "processed").inc()
        except PermanentError as exc:
            MESSAGES_CONSUMED.labels(self.queue, msg_type, "rejected").inc()
            log.error("permanent message failure – sent to DLQ", extra={"message_id": message_id, "error": str(exc)})
            await message.reject(requeue=False)
        except (DatabaseUnavailable, OutcomeUnknown) as exc:
            MESSAGES_CONSUMED.labels(self.queue, msg_type, "requeued").inc()
            log.warning("database problem – message requeued", extra={"message_id": message_id, "error": str(exc)})
            await asyncio.sleep(1)
            await message.nack(requeue=True)
        except Exception:
            MESSAGES_CONSUMED.labels(self.queue, msg_type, "failed").inc()
            log.exception("handler failed – message requeued", extra={"message_id": message_id})
            await asyncio.sleep(0.5)
            await message.nack(requeue=True)
        finally:
            request_id_var.reset(token)
