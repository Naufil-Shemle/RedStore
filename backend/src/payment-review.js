import { HttpError } from './http.js';

// Called while the user's row is locked, before creating a new checkout.
export async function checkUnresolvedPayment(db, userId, items) {
  const { rows } = await db.query(`SELECT e.amount_paise,e.payment_id,e.order_id FROM razorpay_payment_events e
    JOIN orders o ON o.id=e.order_id WHERE o.user_id=$1 AND e.outcome='review'
    AND coalesce((SELECT sum(f.amount_paise) FROM razorpay_refunds f WHERE f.payment_id=e.payment_id),0)<e.amount_paise`, [userId]);
  for (const row of rows) {
    const saved = (await db.query('SELECT product_id,quantity FROM order_items WHERE order_id=$1', [row.order_id])).rows;
    if (saved.length === items.length && saved.every(s => items.some(i => i.productId === s.product_id && i.quantity === s.quantity)))
      throw new HttpError(409, 'A payment for this cart is under review. Check Transactions before paying again.');
  }
}
