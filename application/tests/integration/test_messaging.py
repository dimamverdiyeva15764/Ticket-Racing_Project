"""Outbox, inbox and consumer against the real CockroachDB and RabbitMQ (bonus B1, FT-6)."""
import asyncio
import json
import uuid

import aio_pika
import pytest
from prometheus_client import REGISTRY

from trcommon import outbox
from trcommon.consumer import MessageConsumer
from trcommon.inbox import first_delivery
from trcommon.outbox import OutboxRelay

pytestmark = pytest.mark.integration


async def temp_queue(amqp, routing_key: str):
    channel = await amqp.consumer_channel()
    queue = await channel.declare_queue(f"test.{uuid.uuid4().hex}", auto_delete=True, exclusive=True)
    await queue.bind("tr.events", routing_key=routing_key)
    return queue


async def next_message(queue, timeout=10):
    async with queue.iterator(timeout=timeout) as it:
        async for message in it:
            await message.ack()
            return message


async def test_outbox_row_is_published_with_confirm_and_marked(tests_db, amqp):
    """FT-6: a message is published only from a committed outbox row and marked after the broker confirm."""
    rk = f"test.{uuid.uuid4().hex}"
    queue = await temp_queue(amqp, rk)
    mid = f"test:{uuid.uuid4()}"
    await tests_db.run_txn(lambda c: outbox.enqueue(c, message_id=mid, exchange="tr.events", routing_key=rk,
                                                    msg_type="TestEvent", body={"n": 1}), op="it_enqueue")
    relay = OutboxRelay(tests_db, amqp, poll_ms=100)
    assert await relay.drain() >= 1
    msg = await next_message(queue)
    assert msg.message_id == mid and json.loads(msg.body) == {"n": 1}
    assert msg.delivery_mode == aio_pika.DeliveryMode.PERSISTENT

    async def published(conn):
        cur = await conn.execute("SELECT published_at FROM outbox WHERE message_id = %s", (mid,))
        return (await cur.fetchone())[0]
    assert await tests_db.run_txn(published, op="it_read") is not None


async def test_rolled_back_transaction_publishes_nothing(tests_db, amqp):
    """Outbox atomicity: if the business transaction fails, its message never exists."""
    mid = f"test:{uuid.uuid4()}"

    async def failing(conn):
        await outbox.enqueue(conn, message_id=mid, exchange="tr.events", routing_key="test.none",
                             msg_type="TestEvent", body={})
        raise RuntimeError("business step failed")
    with pytest.raises(RuntimeError):
        await tests_db.run_txn(failing, op="it_enqueue")

    async def exists(conn):
        cur = await conn.execute("SELECT count(*) FROM outbox WHERE message_id = %s", (mid,))
        return (await cur.fetchone())[0]
    assert await tests_db.run_txn(exists, op="it_read") == 0


class _BrokenAmqp:
    async def publish(self, *a, **kw):
        raise ConnectionError("broker unavailable (simulated)")


async def test_broker_outage_keeps_rows_until_publish_succeeds(tests_db, amqp):
    """F-08 / FT-6: while the broker is unavailable the row stays unpublished; afterwards it is delivered."""
    rk = f"test.{uuid.uuid4().hex}"
    queue = await temp_queue(amqp, rk)
    mid = f"test:{uuid.uuid4()}"
    await tests_db.run_txn(lambda c: outbox.enqueue(c, message_id=mid, exchange="tr.events", routing_key=rk,
                                                    msg_type="TestEvent", body={"k": mid}), op="it_enqueue")
    broken = OutboxRelay(tests_db, _BrokenAmqp(), poll_ms=100)
    broken._sleep_on_error = 0
    await asyncio.wait_for(broken.drain(), timeout=10)

    async def state(conn):
        cur = await conn.execute("SELECT published_at, publish_attempts FROM outbox WHERE message_id = %s", (mid,))
        return await cur.fetchone()
    published_at, attempts = await tests_db.run_txn(state, op="it_read")
    assert published_at is None and attempts >= 1

    await tests_db.run_txn(lambda c: c.execute("UPDATE outbox SET claimed_until = NULL WHERE message_id = %s", (mid,)), op="it_unlease")
    await OutboxRelay(tests_db, amqp, poll_ms=100).drain()
    msg = await next_message(queue)
    assert msg.message_id == mid


async def test_inbox_detects_duplicate(tests_db):
    """SAF-5 / FT-6: the second delivery of the same message_id is recognised."""
    mid = f"test:{uuid.uuid4()}"
    assert await tests_db.run_txn(lambda c: first_delivery(c, mid, "tests", "T"), op="it_inbox") is True
    assert await tests_db.run_txn(lambda c: first_delivery(c, mid, "tests", "T"), op="it_inbox") is False


async def test_consumer_processes_redelivered_message_exactly_once(tests_db, amqp):
    """At-least-once delivery + inbox = effectively-once effect: the same message delivered twice
    increments the counter once, and the duplicate is acknowledged and counted."""
    queue_name = f"test.consumer.{uuid.uuid4().hex}"
    channel = await amqp.consumer_channel()
    # RabbitMQ 4 forbids transient non-exclusive queues; an exclusive queue on our own connection is fine.
    q = await channel.declare_queue(queue_name, exclusive=True)
    key = str(uuid.uuid4())
    await tests_db.run_txn(lambda c: c.execute("INSERT INTO scratch (k, v) VALUES (%s, 0)", (key,)), op="it_setup")
    processed = asyncio.Event()

    async def handler(conn, msg_type, body, message):
        await conn.execute("UPDATE scratch SET v = v + 1 WHERE k = %s", (body["k"],))
        return processed.set

    relay = OutboxRelay(tests_db, amqp, poll_ms=100)
    consumer = MessageConsumer(tests_db, amqp, relay, queue=queue_name, consumer_name="tests", handler=handler)
    await consumer.start()
    dup_before = REGISTRY.get_sample_value("tr_inbox_duplicates_total", {"queue": queue_name}) or 0
    mid = f"test:{uuid.uuid4()}"
    for _ in range(2):                                   # the broker delivers the same message twice
        await channel.default_exchange.publish(
            aio_pika.Message(json.dumps({"k": key}).encode(), message_id=mid, type="Inc"), routing_key=queue_name)
    await asyncio.wait_for(processed.wait(), timeout=10)
    for _ in range(50):
        if (REGISTRY.get_sample_value("tr_inbox_duplicates_total", {"queue": queue_name}) or 0) > dup_before:
            break
        await asyncio.sleep(0.1)

    async def read(conn):
        cur = await conn.execute("SELECT v FROM scratch WHERE k = %s", (key,))
        return (await cur.fetchone())[0]
    assert await tests_db.run_txn(read, op="it_read") == 1
    assert (REGISTRY.get_sample_value("tr_inbox_duplicates_total", {"queue": queue_name}) or 0) == dup_before + 1


async def test_invalid_message_goes_to_dead_letter_queue(amqp):
    """MC-8 base: a message that can never be processed is rejected to <queue>.dlq, not retried forever."""
    channel = await amqp.consumer_channel()
    mid = f"test:{uuid.uuid4()}"
    await channel.default_exchange.publish(
        aio_pika.Message(b"this is not json", message_id=mid, type="ReserveSeat"), routing_key="inventory.commands")
    dlq = await channel.get_queue("inventory.commands.dlq")
    found, others = False, []
    for _ in range(150):                                    # up to 30 s
        message = await dlq.get(no_ack=False, fail=False)
        if message is None:
            await asyncio.sleep(0.2)
            continue
        if message.message_id == mid:
            await message.ack()                             # remove our test message from the DLQ
            found = True
            break
        others.append(message)                              # keep other dead letters unacked while scanning
    for message in others:
        await message.nack(requeue=True)                    # ... and give them back afterwards
    assert found, "invalid message did not reach inventory.commands.dlq"


async def _consumer_on_temp_queue(tests_db, amqp, handler):
    channel = await amqp.consumer_channel()
    name = f"test.consumer.{uuid.uuid4().hex}"
    await channel.declare_queue(name, exclusive=True)
    relay = OutboxRelay(tests_db, amqp, poll_ms=100)
    await MessageConsumer(tests_db, amqp, relay, queue=name, consumer_name="tests", handler=handler).start()
    return channel, name


async def test_consumer_requeues_on_database_problem_and_on_handler_error(tests_db, amqp):
    """Consumer failure paths: DatabaseUnavailable and an unexpected handler error both lead to a
    NACK with requeue; the redelivered message is then processed once (nothing lost, nothing doubled)."""
    from trcommon.db import DatabaseUnavailable
    calls = {"n": 0}
    done = asyncio.Event()
    key = str(uuid.uuid4())
    await tests_db.run_txn(lambda c: c.execute("INSERT INTO scratch (k, v) VALUES (%s, 0)", (key,)), op="it_setup")

    async def flaky(conn, msg_type, body, message):
        calls["n"] += 1
        if calls["n"] == 1:
            raise DatabaseUnavailable("simulated outage")
        if calls["n"] == 2:
            raise RuntimeError("simulated bug")
        await conn.execute("UPDATE scratch SET v = v + 1 WHERE k = %s", (key,))
        return done.set

    channel, name = await _consumer_on_temp_queue(tests_db, amqp, flaky)
    await channel.default_exchange.publish(
        aio_pika.Message(json.dumps({}).encode(), message_id=f"test:{uuid.uuid4()}", type="Flaky"), routing_key=name)
    await asyncio.wait_for(done.wait(), timeout=20)

    async def read(conn):
        cur = await conn.execute("SELECT v FROM scratch WHERE k = %s", (key,))
        return (await cur.fetchone())[0]
    assert calls["n"] == 3 and await tests_db.run_txn(read, op="it_read") == 1


async def test_relay_background_loop_publishes_after_wake(tests_db, amqp):
    """The relay loop: wake() after commit publishes immediately; stop() ends the loop; backlog is sampled."""
    rk = f"test.{uuid.uuid4().hex}"
    queue = await temp_queue(amqp, rk)
    relay = OutboxRelay(tests_db, amqp, poll_ms=5000)          # long poll: only wake() can explain fast delivery
    task = asyncio.create_task(relay.run())
    mid = f"test:{uuid.uuid4()}"
    await tests_db.run_txn(lambda c: outbox.enqueue(c, message_id=mid, exchange="tr.events", routing_key=rk,
                                                    msg_type="TestEvent", body={}), op="it_enqueue")
    loop = asyncio.get_running_loop()
    t0 = loop.time()
    relay.wake()
    msg = await next_message(queue)
    assert msg.message_id == mid and loop.time() - t0 < 2
    await relay._sample_backlog()
    relay.stop()
    await asyncio.wait_for(task, timeout=10)
