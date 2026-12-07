"""payment-service: payment records and the only client of the external payment provider.
Implements the payment step of the purchase Saga (FR-05): AuthorisePayment and VoidPayment with an
idempotent payment key (= order_id), provider calls outside transactions, and a circuit breaker."""
