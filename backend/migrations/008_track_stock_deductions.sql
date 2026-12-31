-- Orders paid before stock tracking began never reduced inventory.
ALTER TABLE orders ADD COLUMN stock_deducted boolean NOT NULL DEFAULT false;
