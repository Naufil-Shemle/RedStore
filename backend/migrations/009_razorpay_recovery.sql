ALTER TABLE orders DROP CONSTRAINT orders_status_check;
ALTER TABLE orders ADD CONSTRAINT orders_status_check CHECK (status IN ('pending','paid','cancelled','refunded','review'));
ALTER TABLE razorpay_orders ADD COLUMN last_checked_at timestamptz;
CREATE TABLE razorpay_payment_events (
  payment_id text PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES orders(id),
  amount_paise integer NOT NULL,
  currency text NOT NULL,
  method text NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('confirmed','review')),
  reason text,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX razorpay_events_order ON razorpay_payment_events(order_id);
INSERT INTO razorpay_payment_events(payment_id,order_id,amount_paise,currency,method,outcome)
SELECT r.razorpay_payment_id,r.order_id,p.amount_paise,'INR','card','confirmed'
FROM razorpay_orders r JOIN payments p ON p.order_id=r.order_id
WHERE r.razorpay_payment_id IS NOT NULL AND p.provider='razorpay';
