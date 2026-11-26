-- inventory_db – owned by inventory-service: the only authority on seat ownership.

CREATE TABLE IF NOT EXISTS events (
    event_id      UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    name          STRING      NOT NULL,
    venue         STRING      NULL,
    starts_at     TIMESTAMPTZ NOT NULL,
    sale_opens_at TIMESTAMPTZ NOT NULL,
    created_by    STRING      NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    INDEX events_by_start (starts_at)
);

CREATE TABLE IF NOT EXISTS sections (
    event_id    UUID   NOT NULL REFERENCES events (event_id),
    section     STRING NOT NULL,
    price_cents INT8   NOT NULL CHECK (price_cents >= 0),
    seat_count  INT8   NOT NULL CHECK (seat_count BETWEEN 1 AND 50),   -- at most 50 seats per range (SCL-2)
    PRIMARY KEY (event_id, section)
);

-- One row per seat. Every state change is ONE conditional UPDATE on this row inside a
-- SERIALIZABLE transaction, so two buyers can never both win a seat (SAF-1).
CREATE TABLE IF NOT EXISTS seats (
    event_id     UUID        NOT NULL,
    section      STRING      NOT NULL,
    seat_no      INT8        NOT NULL,
    status       STRING      NOT NULL DEFAULT 'AVAILABLE'
                             CHECK (status IN ('AVAILABLE', 'HELD', 'PAYING', 'SOLD')),
    hold_token   UUID        NULL,                                     -- = order_id of the holder
    holder       STRING      NULL,                                     -- username of the holder
    hold_expires TIMESTAMPTZ NULL,                                     -- set from the DB clock: now() + hold time
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (event_id, section, seat_no),
    CONSTRAINT seat_hold_consistent CHECK (
        (status = 'AVAILABLE' AND hold_token IS NULL)
        OR (status IN ('HELD', 'PAYING', 'SOLD') AND hold_token IS NOT NULL)
    )
);
CREATE INDEX IF NOT EXISTS seats_by_token ON seats (hold_token) WHERE hold_token IS NOT NULL;
CREATE INDEX IF NOT EXISTS seats_held_expiry ON seats (hold_expires) WHERE status = 'HELD';

CREATE TABLE IF NOT EXISTS outbox (
    id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    message_id       STRING      NOT NULL UNIQUE,
    exchange         STRING      NOT NULL,
    routing_key      STRING      NOT NULL,
    msg_type         STRING      NOT NULL,
    correlation_id   STRING      NULL,
    body             JSONB       NOT NULL,
    headers          JSONB       NOT NULL DEFAULT '{}',
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    claimed_until    TIMESTAMPTZ NULL,
    published_at     TIMESTAMPTZ NULL,
    publish_attempts INT8        NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS outbox_unpublished ON outbox (created_at) WHERE published_at IS NULL;

CREATE TABLE IF NOT EXISTS inbox (
    message_id  STRING      PRIMARY KEY,
    consumer    STRING      NOT NULL,
    msg_type    STRING      NULL,
    received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
