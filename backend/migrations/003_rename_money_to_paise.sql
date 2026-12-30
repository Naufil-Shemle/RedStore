-- Existing demo amounts are interpreted as INR minor units. No exchange rate is applied.
ALTER TABLE products RENAME COLUMN price_cents TO price_paise;
ALTER TABLE demo_cards RENAME COLUMN balance_cents TO balance_paise;
ALTER TABLE orders RENAME COLUMN total_cents TO total_paise;
ALTER TABLE order_items RENAME COLUMN unit_cents TO unit_paise;
ALTER TABLE payments RENAME COLUMN amount_cents TO amount_paise;

COMMENT ON COLUMN products.price_paise IS 'Indian rupees in paise (100 paise = 1 INR)';
COMMENT ON COLUMN demo_cards.balance_paise IS 'Simulated INR balance in paise';
COMMENT ON COLUMN orders.total_paise IS 'Order total in INR paise';
COMMENT ON COLUMN order_items.unit_paise IS 'Unit price in INR paise';
COMMENT ON COLUMN payments.amount_paise IS 'Payment amount in INR paise';
