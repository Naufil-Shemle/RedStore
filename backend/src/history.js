import { Router } from 'express';
import { requireUser } from './auth.js';
import { HttpError } from './http.js';

export function historyRoutes(db, config) {
  const router = Router();
  router.use(requireUser(config));
  const select = `SELECT o.id AS order_id,o.total_paise,o.paid_at,p.transaction_id,
    (SELECT json_agg(json_build_object('productId',i.product_id,'name',i.name,'image',i.image,
      'unitPaise',i.unit_paise,'quantity',i.quantity) ORDER BY i.product_id) FROM order_items i WHERE i.order_id=o.id) AS items
    FROM orders o JOIN payments p ON p.order_id=o.id WHERE o.user_id=$1 AND o.status='paid'`;
  router.get('/orders', async (req, res) => {
    const result = await db.query(`${select} ORDER BY o.paid_at DESC`, [req.userId]);
    res.json({ orders: result.rows });
  });
  router.get('/transactions/:transactionId', async (req, res) => {
    if (!/^TX-[0-9A-F-]{36}$/.test(req.params.transactionId)) throw new HttpError(404, 'Transaction not found');
    const result = await db.query(`${select} AND p.transaction_id=$2`, [req.userId,req.params.transactionId]);
    if (!result.rowCount) throw new HttpError(404, 'Transaction not found');
    res.json({ order: result.rows[0] });
  });
  return router;
}
