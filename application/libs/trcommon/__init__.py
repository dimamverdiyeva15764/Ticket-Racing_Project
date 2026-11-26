"""trcommon – the shared library used by every TicketRace service.

Modules:
    config      settings from environment variables (contracts/CONFIG.md)
    log         JSON logging with request / saga correlation IDs
    metrics     Prometheus metrics shared by all services
    db          connection pool and run_txn (serializable transactions with retries)
    amqp        RabbitMQ connection and confirmed publishing
    topology    exchanges and queues (contracts/MESSAGES.md) – declared by every service
    outbox      Transactional Outbox: enqueue in the business transaction + relay
    inbox       Inbox: deduplicate redelivered messages
    consumer    message consumer: inbox + handler + outbox in one transaction, ack after commit
    idempotency client Idempotency-Key handling
    auth        JWT creation / verification and role checks
    http        FastAPI helpers: error format, request IDs, HTTP metrics
    crash       test-only crash points (CRASH_AT)
"""
