-- orders_db – owned by order-service (users, orders, Saga state, KV service).
-- Every statement is idempotent (IF NOT EXISTS) so the migration can be re-run safely (MNT-3).

CREATE TABLE IF NOT EXISTS users (
    username      STRING      PRIMARY KEY,                        -- PK = unique usernames (SAF-4)
    password_hash STRING      NOT NULL,                           -- bcrypt, cost 12 (SEC-1)
    role          STRING      NOT NULL CHECK (role IN ('buyer', 'organizer', 'admin')),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS orders (
    order_id       UUID        PRIMARY KEY,                       -- also saga_id, hold token, payment key
    username       STRING      NOT NULL,
    event_id       UUID        NOT NULL,
    section        STRING      NOT NULL,
    seat_no        INT8        NULL,                              -- known after the hold
    best_available BOOL        NOT NULL DEFAULT false,
    status         STRING      NOT NULL CHECK (status IN ('PENDING', 'HELD', 'PAYING', 'CONFIRMED',
                                                          'REJECTED', 'CANCELLED', 'EXPIRED', 'UNDER_REVIEW')),
    expires_at     TIMESTAMPTZ NULL,
    reason         STRING      NULL,
    amount_cents   INT8        NULL,                              -- backlog (FR-05)
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    INDEX orders_by_user (username, created_at DESC)
);

-- Client idempotency: one row per (user, Idempotency-Key). Same key + same body -> same order.
CREATE TABLE IF NOT EXISTS idempotency_keys (
    username     STRING      NOT NULL,
    idem_key     UUID        NOT NULL,
    operation    STRING      NOT NULL,                            -- 'create_order', 'release_order', ...
    request_hash STRING      NOT NULL,                            -- SHA-256 of the canonical request body
    order_id     UUID        NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (username, idem_key)
);

-- Persistent Saga state: timers are rows, not memory, so any replica can recover any Saga.
CREATE TABLE IF NOT EXISTS sagas (
    saga_id        UUID        PRIMARY KEY,                       -- = order_id
    state          STRING      NOT NULL CHECK (state IN ('RESERVING', 'HELD', 'LOCKING', 'AUTHORISING',
                                                         'CONFIRMING', 'VOIDING', 'RELEASING', 'COMPLETED',
                                                         'REJECTED', 'CANCELLED', 'EXPIRED', 'NEEDS_ATTENTION')),
    current_step   STRING      NULL,                              -- RESERVE / RELEASE / LOCK / ... (NULL when waiting for the buyer)
    attempt        INT8        NOT NULL DEFAULT 1,
    next_action_at TIMESTAMPTZ NULL,                              -- when the recovery loop must act (resend / time out)
    deadline_at    TIMESTAMPTZ NULL,                              -- hold expiry while HELD
    version        INT8        NOT NULL DEFAULT 0,
    last_error     STRING      NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sagas_due ON sagas (next_action_at) WHERE next_action_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS saga_log (
    saga_id    UUID        NOT NULL,
    seq        INT8        NOT NULL DEFAULT unique_rowid(),
    from_state STRING      NULL,
    to_state   STRING      NOT NULL,
    cause      STRING      NOT NULL,
    message_id STRING      NULL,
    at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (saga_id, seq)
);

-- Transactional Outbox: written in the same transaction as the business change.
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
    claimed_until    TIMESTAMPTZ NULL,                            -- lease so two relays rarely publish the same row
    published_at     TIMESTAMPTZ NULL,
    publish_attempts INT8        NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS outbox_unpublished ON outbox (created_at) WHERE published_at IS NULL;

-- Inbox: a redelivered message hits the primary key and has no second effect.
CREATE TABLE IF NOT EXISTS inbox (
    message_id  STRING      PRIMARY KEY,
    consumer    STRING      NOT NULL,
    msg_type    STRING      NULL,
    received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Backlog tables (FR-08 KV service, FR-10 DLQ replay audit) – created now so the schema is frozen.
CREATE TABLE IF NOT EXISTS kv_namespaces (
    namespace  STRING      PRIMARY KEY,
    owner      STRING      NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS kv_entries (
    namespace  STRING      NOT NULL,
    item_key   STRING      NOT NULL,
    value      STRING      NOT NULL,
    version    INT8        NOT NULL DEFAULT 1,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (namespace, item_key)
);
CREATE TABLE IF NOT EXISTS dlq_replays (
    replay_id   UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    message_id  STRING      NOT NULL,
    queue       STRING      NOT NULL,
    replayed_by STRING      NOT NULL,
    reason      STRING      NULL,
    replayed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
