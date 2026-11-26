"""RabbitMQ topology from contracts/MESSAGES.md.

Every service declares the whole topology at start-up. Declarations are idempotent, and because all
services use this one module the arguments always match (a mismatch would make RabbitMQ refuse)."""
import aio_pika

EXCHANGES = {
    "tr.commands": aio_pika.ExchangeType.DIRECT,
    "tr.replies": aio_pika.ExchangeType.DIRECT,
    "tr.events": aio_pika.ExchangeType.TOPIC,
    "tr.dlx": aio_pika.ExchangeType.DIRECT,
    # order-service only: "order X changed" hints so a waiting HTTP request on ANY replica wakes up.
    # Not part of the Saga's reliability – a lost hint only means the request notices on its next poll.
    "tr.notify": aio_pika.ExchangeType.FANOUT,
}

# queue -> list of (exchange, routing key) bindings
QUEUES = {
    "inventory.commands": [("tr.commands", "inventory")],
    "payment.commands": [("tr.commands", "payment")],
    "order.saga-replies": [("tr.replies", "order")],
    "order.saga-events": [("tr.events", "inventory.#")],
}

DELIVERY_LIMIT = 5


def queue_arguments(queue: str) -> dict:
    return {
        "x-queue-type": "quorum",                 # replicated by Raft when RabbitMQ runs as a cluster
        "x-delivery-limit": DELIVERY_LIMIT,       # after 5 failed deliveries ...
        "x-dead-letter-exchange": "tr.dlx",       # ... the broker moves the message to <queue>.dlq
        "x-dead-letter-routing-key": queue,
    }


async def declare_topology(channel: aio_pika.abc.AbstractChannel) -> None:
    exchanges = {}
    for name, kind in EXCHANGES.items():
        exchanges[name] = await channel.declare_exchange(name, kind, durable=True)
    for queue, bindings in QUEUES.items():
        dlq = await channel.declare_queue(f"{queue}.dlq", durable=True, arguments={"x-queue-type": "quorum"})
        await dlq.bind(exchanges["tr.dlx"], routing_key=queue)
        q = await channel.declare_queue(queue, durable=True, arguments=queue_arguments(queue))
        for exchange, routing_key in bindings:
            await q.bind(exchanges[exchange], routing_key=routing_key)
