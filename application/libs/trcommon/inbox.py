"""Inbox (AD-04, bonus B1): makes at-least-once delivery have an effectively-once business effect.

first_delivery() inserts the message ID in the SAME transaction as the business change. If the
broker redelivers the message (e.g. the consumer crashed after commit but before ack), the insert
finds the existing row, returns False, and the handler is skipped."""


async def first_delivery(conn, message_id: str, consumer: str, msg_type: str | None) -> bool:
    cur = await conn.execute(
        "INSERT INTO inbox (message_id, consumer, msg_type) VALUES (%s, %s, %s) "
        "ON CONFLICT (message_id) DO NOTHING RETURNING message_id",
        (message_id, consumer, msg_type),
    )
    return (await cur.fetchone()) is not None
