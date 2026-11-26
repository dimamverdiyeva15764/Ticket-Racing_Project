"""payment-service: payment records and the only client of the external payment provider.
Phase 2 baseline: running service with database, broker, outbox and consumer; the payment logic
(AuthorisePayment, VoidPayment, circuit breaker) is backlog (FR-05)."""
