ALTER TABLE mail_outbox ADD COLUMN lease_token uuid;
ALTER TABLE mail_outbox ADD COLUMN lease_until timestamptz;
ALTER TABLE razorpay_payment_events ADD COLUMN transaction_id text;
UPDATE razorpay_payment_events SET transaction_id='TX-' || upper(gen_random_uuid()::text)
  WHERE outcome='review';
ALTER TABLE razorpay_payment_events ADD CONSTRAINT review_transaction_id_required
  CHECK (outcome <> 'review' OR transaction_id IS NOT NULL);
CREATE UNIQUE INDEX razorpay_review_transaction_id ON razorpay_payment_events(transaction_id)
  WHERE transaction_id IS NOT NULL;
