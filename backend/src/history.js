import { Router } from 'express';
import { z } from 'zod';
import { requireUser } from './auth.js';
import { HttpError, parse } from './http.js';
import { transaction } from './db.js';

export function historyRoutes(db, config) {
  const router = Router();
  const auth = requireUser(config, db);
  const select = `SELECT o.id AS order_id,o.total_paise,o.paid_at,o.created_at,o.status,o.delivery_address,p.transaction_id,p.provider,
    (SELECT json_agg(json_build_object('productId',i.product_id,'name',i.name,'image',i.image,
      'unitPaise',i.unit_paise,'quantity',i.quantity) ORDER BY i.product_id) FROM order_items i WHERE i.order_id=o.id) AS items
    FROM orders o LEFT JOIN payments p ON p.order_id=o.id WHERE o.user_id=$1`;
  router.get('/orders', auth, async (req, res) => {
    const { limit, offset, status } = parse(z.object({
      limit: z.coerce.number().int().min(1).max(100).default(20),
      offset: z.coerce.number().int().min(0).max(2147483647).default(0),
      status: z.enum(['completed','cancelled','review','transactions']).default('completed')
    }), req.query);
    const condition = status === 'cancelled' ? " AND o.status='cancelled'" : status === 'review' ? " AND o.status='review'" :
      status === 'transactions' ? " AND p.id IS NOT NULL AND o.status IN ('paid','refunded','review')" : " AND o.status IN ('paid','refunded')";
    const result = await db.query(select + condition + ' ORDER BY o.created_at DESC,o.id DESC LIMIT $2 OFFSET $3', [req.userId,limit,offset]);
    const count = (await db.query('SELECT count(*)::int AS total FROM orders o LEFT JOIN payments p ON p.order_id=o.id WHERE o.user_id=$1' + condition, [req.userId])).rows[0].total;
    res.json({ orders: result.rows, total: count, limit, offset });
  });
  router.get('/transactions/:transactionId', auth, async (req, res) => {
    if (!/^TX-[0-9A-F-]{36}$/.test(req.params.transactionId)) throw new HttpError(404, 'Transaction not found');
    const result = await db.query(select + " AND o.status IN ('paid','refunded','review') AND p.transaction_id=$2", [req.userId,req.params.transactionId]);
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
