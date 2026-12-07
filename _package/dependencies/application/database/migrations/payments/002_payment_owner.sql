-- payments_db 002 – purchase step (FR-05): who paid, with which tokenised method, and the last
-- provider error, so a buyer can list their own payments (GET /payments).
ALTER TABLE payments ADD COLUMN IF NOT EXISTS username       STRING NULL;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS payment_method STRING NULL;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS last_error     STRING NULL;
CREATE INDEX IF NOT EXISTS payments_by_user ON payments (username, created_at DESC);
