"""Prometheus metrics shared by all services (exposed on /metrics).

Prometheus adds the `job` and `instance` labels when it scrapes, so the service name is not a label here."""
from prometheus_client import Counter, Gauge, Histogram

HTTP_REQUESTS = Counter("tr_http_requests_total", "HTTP requests", ["method", "route", "status"])
HTTP_SECONDS = Histogram(
    "tr_http_request_seconds", "HTTP request latency", ["method", "route"],
    buckets=(0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10),
)

TXN_TOTAL = Counter("tr_db_txn_total", "Database transactions by outcome", ["op", "outcome"])
TXN_RETRIES = Counter("tr_db_txn_retries_total", "Transaction restarts after SQLSTATE 40001", ["op"])
TXN_SECONDS = Histogram("tr_db_txn_seconds", "Committed transaction duration incl. retries", ["op"],
                        buckets=(0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5))

OUTBOX_PUBLISHED = Counter("tr_outbox_published_total", "Outbox rows published with broker confirm")
OUTBOX_PUBLISH_ERRORS = Counter("tr_outbox_publish_errors_total", "Failed publish attempts")
OUTBOX_BACKLOG = Gauge("tr_outbox_backlog", "Unpublished outbox rows (sampled)")

MESSAGES_CONSUMED = Counter("tr_messages_consumed_total", "Consumed messages by outcome", ["queue", "type", "outcome"])
INBOX_DUPLICATES = Counter("tr_inbox_duplicates_total", "Redelivered messages skipped by the inbox", ["queue"])

SAGA_TRANSITIONS = Counter("tr_saga_transitions_total", "Saga state transitions", ["from_state", "to_state"])
SAGA_RECOVERY_ACTIONS = Counter("tr_saga_recovery_actions_total", "Actions taken by the recovery loop", ["state", "action"])
IDEMPOTENT_REPLAYS = Counter("tr_idempotent_replays_total", "Requests answered from a stored idempotency key")

HOLDS = Counter("tr_seat_holds_total", "Seat hold attempts by result", ["result"])
SWEEPER_RELEASED = Counter("tr_sweeper_released_total", "Expired holds released by the sweeper")
PAYMENTS = Counter("tr_payments_total", "Payment provider outcomes", ["operation", "result"])
CIRCUIT_STATE = Gauge("tr_payment_circuit_open", "1 while the payment provider circuit breaker is open")
