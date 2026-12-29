CREATE TABLE users (
  id uuid PRIMARY KEY,
  email text NOT NULL UNIQUE,
  name text NOT NULL,
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE products (
  id integer PRIMARY KEY,
  name text NOT NULL,
  description text NOT NULL,
  image text NOT NULL,
  price_cents integer NOT NULL CHECK (price_cents > 0),
  featured boolean NOT NULL DEFAULT false
);
CREATE TABLE cart_items (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id integer NOT NULL REFERENCES products(id),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 20),
  PRIMARY KEY (user_id, product_id)
);
CREATE TABLE demo_cards (
  id text PRIMARY KEY,
  valid_until date NOT NULL,
  active boolean NOT NULL DEFAULT true,
  balance_cents integer NOT NULL CHECK (balance_cents >= 0)
);
CREATE TABLE orders (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  total_cents integer NOT NULL CHECK (total_cents > 0),
  status text NOT NULL CHECK (status IN ('pending', 'paid')),
  created_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz
);
CREATE INDEX orders_user_created ON orders(user_id, created_at DESC);
CREATE TABLE order_items (
  order_id uuid NOT NULL REFERENCES orders(id),
  product_id integer NOT NULL REFERENCES products(id),
  name text NOT NULL,
  image text NOT NULL,
  unit_cents integer NOT NULL CHECK (unit_cents > 0),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 20),
  PRIMARY KEY (order_id, product_id)
);
CREATE TABLE payment_intents (
  id uuid PRIMARY KEY,
  order_id uuid NOT NULL UNIQUE REFERENCES orders(id),
  card_id text NOT NULL REFERENCES demo_cards(id),
  otp_hash text NOT NULL,
  otp_salt text NOT NULL,
  otp_expires_at timestamptz NOT NULL,
  sent_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5)
);
CREATE TABLE payments (
  id uuid PRIMARY KEY,
  transaction_id text NOT NULL UNIQUE,
  order_id uuid NOT NULL UNIQUE REFERENCES orders(id),
  card_id text NOT NULL REFERENCES demo_cards(id),
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE mail_outbox (
  id uuid PRIMARY KEY,
  order_id uuid NOT NULL UNIQUE REFERENCES orders(id),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
