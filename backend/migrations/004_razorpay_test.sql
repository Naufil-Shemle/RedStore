CREATE TABLE razorpay_orders (
  order_id uuid PRIMARY KEY REFERENCES orders(id),
  razorpay_order_id text NOT NULL UNIQUE,
  razorpay_payment_id text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE payments ALTER COLUMN card_id DROP NOT NULL;
ALTER TABLE payments ADD COLUMN provider text NOT NULL DEFAULT 'demo';
ALTER TABLE payments ADD CONSTRAINT payments_provider_check
  CHECK ((provider = 'demo' AND card_id IS NOT NULL) OR
         (provider = 'razorpay' AND card_id IS NULL));
