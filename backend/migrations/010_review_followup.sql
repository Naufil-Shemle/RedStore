-- Reserve the local order before contacting the test gateway.
ALTER TABLE razorpay_orders ALTER COLUMN razorpay_order_id DROP NOT NULL;
ALTER TABLE razorpay_orders ADD COLUMN gateway_key_id text;
CREATE INDEX razorpay_orders_recovery ON razorpay_orders(last_checked_at,created_at);
CREATE INDEX account_tokens_expiry ON account_tokens(expires_at);
CREATE INDEX payment_code_sends_created ON payment_code_sends(created_at);
CREATE TABLE razorpay_refunds (
  refund_id text PRIMARY KEY,
  payment_id text NOT NULL REFERENCES razorpay_payment_events(payment_id),
  amount_paise integer NOT NULL CHECK (amount_paise>0),
  recorded_at timestamptz NOT NULL DEFAULT now()
);
-- Old account verification links are no longer accepted.
DELETE FROM account_tokens WHERE purpose='verify';
ALTER TABLE account_tokens DROP CONSTRAINT account_tokens_purpose_check;
ALTER TABLE account_tokens ADD CONSTRAINT account_tokens_purpose_check CHECK (purpose='reset');
ALTER TABLE users DROP COLUMN email_verified_at;
