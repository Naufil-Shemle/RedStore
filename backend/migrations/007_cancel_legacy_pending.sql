-- Old gateway orders cannot be resumed by the simulated checkout.
-- Preserve completed orders and all historical payment records.
UPDATE orders SET status='cancelled'
WHERE status='pending'
  AND id IN (SELECT order_id FROM razorpay_orders)
  AND id NOT IN (SELECT order_id FROM payment_intents);
