ALTER TABLE users ADD COLUMN session_version integer NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN email_verified_at timestamptz;
CREATE TABLE account_tokens (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('verify','reset')),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX account_tokens_user ON account_tokens(user_id,purpose,created_at DESC);
CREATE TABLE payment_code_sends (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payment_code_sends_user ON payment_code_sends(user_id,created_at DESC);
ALTER TABLE products ADD COLUMN stock_quantity integer NOT NULL DEFAULT 100 CHECK (stock_quantity>=0);
ALTER TABLE products ADD COLUMN category text NOT NULL DEFAULT 'Training';
ALTER TABLE orders ADD COLUMN delivery_address text;
ALTER TABLE orders DROP CONSTRAINT orders_status_check;
ALTER TABLE orders ADD CONSTRAINT orders_status_check CHECK (status IN ('pending','paid','cancelled','refunded'));
ALTER TABLE mail_outbox ADD COLUMN failed_at timestamptz;
