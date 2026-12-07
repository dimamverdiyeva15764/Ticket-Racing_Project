-- payments_db – owned by payment-service. The payment logic itself is backlog (FR-05);
-- the schema is created now so that the shared contract is frozen.

CREATE TABLE IF NOT EXISTS payments (
    payment_key  UUID        PRIMARY KEY,                     -- = order_id; idempotency key at the provider
    order_id     UUID        NOT NULL,
    amount_cents INT8        NOT NULL CHECK (amount_cents >= 0),
    status       STRING      NOT NULL CHECK (status IN ('PENDING', 'AUTHORISED', 'DECLINED', 'UNKNOWN', 'VOIDED')),
    provider_ref STRING      NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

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
