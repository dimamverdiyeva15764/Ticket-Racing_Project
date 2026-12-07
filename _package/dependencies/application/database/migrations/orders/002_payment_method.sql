-- orders_db 002 – purchase step (FR-05): the tokenised test payment method chosen at confirm time.
-- Never a card number: only a provider token such as 'pm_card_visa'.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_method STRING NULL;
