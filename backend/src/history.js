import { Router } from 'express';
import { z } from 'zod';
import { requireUser } from './auth.js';
import { HttpError, parse } from './http.js';
import { transaction } from './db.js';

export function historyRoutes(db, config) {
  const router = Router();
  const auth = requireUser(config, db);
  // A gateway capture needing review may have no fulfilled payment row. Give each
  // capture its own record, including duplicates on an already paid order.
  const records = `WITH records AS (
    SELECT p.order_id,p.transaction_id,p.provider,p.amount_paise,'INR'::text AS currency,false AS is_review,
      coalesce((SELECT sum(f.amount_paise)::int FROM razorpay_refunds f
        JOIN razorpay_orders r ON r.razorpay_payment_id=f.payment_id WHERE r.order_id=p.order_id),0) AS refunded_paise
    FROM payments p
    UNION ALL
    SELECT e.order_id,e.transaction_id,'razorpay',e.amount_paise,e.currency,true,
      coalesce((SELECT sum(f.amount_paise)::int FROM razorpay_refunds f WHERE f.payment_id=e.payment_id),0)
    FROM razorpay_payment_events e WHERE e.outcome='review'
  ) `;
  const select = `SELECT o.id AS order_id,o.total_paise,o.paid_at,o.created_at,
    CASE WHEN p.is_review THEN CASE WHEN p.refunded_paise>=p.amount_paise THEN 'refunded' ELSE 'payment_review' END ELSE o.status END AS status,
    o.delivery_address,p.transaction_id,p.provider,p.is_review,p.amount_paise AS payment_paise,p.currency,p.refunded_paise,
    (SELECT json_agg(json_build_object('productId',i.product_id,'name',i.name,'image',i.image,
      'unitPaise',i.unit_paise,'quantity',i.quantity) ORDER BY i.product_id) FROM order_items i WHERE i.order_id=o.id) AS items
    FROM orders o LEFT JOIN records p ON p.order_id=o.id WHERE o.user_id=$1`;
  router.get('/orders', auth, async (req, res) => {
    const { limit, offset, status } = parse(z.object({
      limit: z.coerce.number().int().min(1).max(100).default(20),
      offset: z.coerce.number().int().min(0).max(2147483647).default(0),
      status: z.enum(['completed','cancelled','transactions']).default('completed')
    }), req.query);
    const condition = status === 'cancelled' ? " AND o.status='cancelled' AND p.transaction_id IS NULL" :
      status === 'transactions' ? " AND p.transaction_id IS NOT NULL" :
        " AND p.is_review=false AND o.status IN ('paid','refunded','review')";
    const result = await db.query(records + select + condition + ' ORDER BY o.created_at DESC,o.id DESC,p.transaction_id LIMIT $2 OFFSET $3', [req.userId,limit,offset]);
    const count = (await db.query(records + 'SELECT count(*)::int AS total FROM orders o LEFT JOIN records p ON p.order_id=o.id WHERE o.user_id=$1' + condition, [req.userId])).rows[0].total;
    res.json({ orders: result.rows, total: count, limit, offset });
  });
  router.get('/transactions/:transactionId', auth, async (req, res) => {
    if (!/^TX-[0-9A-F-]{36}$/.test(req.params.transactionId)) throw new HttpError(404, 'Transaction not found');
    const result = await db.query(records + select + ' AND p.transaction_id=$2', [req.userId,req.params.transactionId]);
    if (!result.rowCount) throw new HttpError(404, 'Transaction not found');
    res.json({ order: result.rows[0] });
  });
  router.post('/orders/:id/refund', auth, async (req, res) => {
    const id = parse(z.string().uuid(), req.params.id);
    await transaction(db, async client => {
      const order = (await client.query('SELECT o.*,p.card_id,p.provider FROM orders o JOIN payments p ON p.order_id=o.id WHERE o.id=$1 AND o.user_id=$2 FOR UPDATE OF o', [id,req.userId])).rows[0];
      if (!order) throw new HttpError(404, 'Order not found');
      if (order.status !== 'paid') throw new HttpError(409, 'Order is not eligible for a refund');
      if (order.provider !== 'demo' || !order.card_id) throw new HttpError(409, 'Historical payments cannot be refunded here');
      await client.query('UPDATE demo_cards SET balance_paise=balance_paise+$2 WHERE id=$1', [order.card_id,order.total_paise]);
      if (order.stock_deducted) {
        await client.query('SELECT p.id FROM products p JOIN order_items i ON i.product_id=p.id WHERE i.order_id=$1 ORDER BY p.id FOR UPDATE OF p', [id]);
        await client.query('UPDATE products p SET stock_quantity=p.stock_quantity+i.quantity FROM order_items i WHERE i.order_id=$1 AND p.id=i.product_id', [id]);
      }
      await client.query("UPDATE orders SET status='refunded' WHERE id=$1", [id]);
    });
    res.json({ ok: true });
  });
  return router;
}
