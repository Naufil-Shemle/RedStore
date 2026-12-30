import { Router } from 'express';
import Razorpay from 'razorpay';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { transaction } from './db.js';
import { requireUser } from './auth.js';
import { HttpError, parse } from './http.js';
import { itemsSchema, productRows } from './shop.js';

export function razorpayEnabled(config) {
  return /^rzp_test_[A-Za-z0-9]+$/.test(config.razorpayKeyId || '') &&
    Boolean(config.razorpayKeySecret && !/your_|replace|placeholder/i.test(config.razorpayKeySecret));
}
export function createRazorpayClient(config) {
  if (!razorpayEnabled(config)) return null;
  return new Razorpay({ key_id: config.razorpayKeyId, key_secret: config.razorpayKeySecret });
}
export function validSignature(body, signature, secret) {
  if (!secret || typeof signature !== 'string' || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = createHmac('sha256', secret).update(body).digest();
  return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}
async function gatewayCall(fn) {
  try { return await fn(); }
  catch { throw new HttpError(502, 'Razorpay could not be reached. Please try again.'); }
}
async function findOrder(db, id, userId) {
  const { rows } = await db.query(`SELECT o.id,o.user_id,o.total_paise,o.status,r.razorpay_order_id,r.razorpay_payment_id
    FROM orders o JOIN razorpay_orders r ON r.order_id=o.id WHERE o.id=$1${userId ? ' AND o.user_id=$2' : ''}`,
  userId ? [id, userId] : [id]);
  if (!rows.length) throw new HttpError(404, 'Payment order not found');
  return rows[0];
}
async function settle(db, client, order, paymentId) {
  const payment = await gatewayCall(() => client.payments.fetch(paymentId));
  if (payment.order_id !== order.razorpay_order_id || payment.amount !== order.total_paise ||
      payment.currency !== 'INR' || payment.method !== 'card') {
    throw new HttpError(409, 'Payment does not match this order');
  }
  if (payment.status !== 'captured') return { status: 'pending' };
  return transaction(db, async tx => {
    const locked = (await tx.query(`SELECT o.*,r.razorpay_payment_id FROM orders o
      JOIN razorpay_orders r ON r.order_id=o.id WHERE o.id=$1 FOR UPDATE OF o,r`, [order.id])).rows[0];
    if (locked.status === 'paid') {
      if (locked.razorpay_payment_id !== paymentId) throw new HttpError(409, 'Order already paid');
      const saved = (await tx.query('SELECT transaction_id FROM payments WHERE order_id=$1', [order.id])).rows[0];
      return { status: 'paid', orderId: order.id, transactionId: saved.transaction_id, totalPaise: locked.total_paise };
    }
    if (locked.status !== 'pending') throw new HttpError(409, 'Order is no longer pending');
    const transactionId = `TX-${randomUUID().toUpperCase()}`;
    await tx.query('UPDATE razorpay_orders SET razorpay_payment_id=$2 WHERE order_id=$1', [order.id, paymentId]);
    await tx.query("UPDATE orders SET status='paid',paid_at=now() WHERE id=$1", [order.id]);
    await tx.query(`INSERT INTO payments(id,transaction_id,order_id,card_id,amount_paise,provider)
      VALUES($1,$2,$3,NULL,$4,'razorpay')`, [randomUUID(),transactionId,order.id,locked.total_paise]);
    await tx.query('INSERT INTO mail_outbox(id,order_id) VALUES($1,$2)', [randomUUID(),order.id]);
    await tx.query(`DELETE FROM cart_items c USING order_items i WHERE i.order_id=$1 AND c.user_id=$2
      AND c.product_id=i.product_id AND c.quantity<=i.quantity`, [order.id,locked.user_id]);
    await tx.query(`UPDATE cart_items c SET quantity=c.quantity-i.quantity FROM order_items i
      WHERE i.order_id=$1 AND c.user_id=$2 AND c.product_id=i.product_id AND c.quantity>i.quantity`, [order.id,locked.user_id]);
    return { status: 'paid', orderId: order.id, transactionId, totalPaise: locked.total_paise };
  });
}

export function razorpayRoutes(db, config, client = createRazorpayClient(config)) {
  const router = Router();
  router.use(requireUser(config));
  router.get('/config', (_req, res) => res.json({ enabled: Boolean(client) }));
  router.use((_req, _res, next) => client ? next() : next(new HttpError(503, 'Razorpay Test Mode is not configured')));
  router.post('/orders', async (req, res) => {
    const items = parse(itemsSchema.refine(list => list.length > 0, 'Cart is empty'), req.body.items);
    const order = await transaction(db, async tx => {
      const products = await productRows(tx, items);
      const byId = new Map(products.map(p => [p.id,p]));
      const total = items.reduce((sum, item) => sum + byId.get(item.productId).price_paise * item.quantity, 0);
      if (!Number.isSafeInteger(total) || total > 2147483647) throw new HttpError(400, 'Order total is too large');
      const id = randomUUID();
      await tx.query("INSERT INTO orders(id,user_id,total_paise,status) VALUES($1,$2,$3,'pending')", [id,req.userId,total]);
      for (const item of items) {
        const p = byId.get(item.productId);
        await tx.query('INSERT INTO order_items(order_id,product_id,name,image,unit_paise,quantity) VALUES($1,$2,$3,$4,$5,$6)',
          [id,p.id,p.name,p.image,p.price_paise,item.quantity]);
      }
      return { id, total };
    });
    try {
      const remote = await gatewayCall(() => client.orders.create({ amount: order.total, currency: 'INR', receipt: order.id }));
      await db.query('INSERT INTO razorpay_orders(order_id,razorpay_order_id) VALUES($1,$2)', [order.id,remote.id]);
      res.status(201).json({ orderId: order.id, razorpayOrderId: remote.id, keyId: config.razorpayKeyId,
        totalPaise: order.total, currency: 'INR' });
    } catch (error) {
      await db.query("UPDATE orders SET status='cancelled' WHERE id=$1", [order.id]);
      throw error;
    }
  });
  router.post('/orders/:id/verify', async (req, res) => {
    const id = parse(z.string().uuid(), req.params.id);
    const input = parse(z.object({ razorpay_order_id: z.string(), razorpay_payment_id: z.string().regex(/^pay_[A-Za-z0-9]+$/),
      razorpay_signature: z.string() }), req.body);
    const order = await findOrder(db, id, req.userId);
    if (input.razorpay_order_id !== order.razorpay_order_id ||
        !validSignature(`${order.razorpay_order_id}|${input.razorpay_payment_id}`, input.razorpay_signature, config.razorpayKeySecret)) {
      throw new HttpError(400, 'Invalid payment signature');
    }
    res.json(await settle(db, client, order, input.razorpay_payment_id));
  });
  router.post('/orders/:id/check', async (req, res) => {
    const id = parse(z.string().uuid(), req.params.id);
    const order = await findOrder(db, id, req.userId);
    const payments = await gatewayCall(() => client.orders.fetchPayments(order.razorpay_order_id));
    const captured = payments.items?.find(p => p.status === 'captured' && p.method === 'card');
    res.json(captured ? await settle(db, client, order, captured.id) : { status: 'pending' });
  });
  router.get('/orders/:id', async (req, res) => {
    const order = await findOrder(db, parse(z.string().uuid(), req.params.id), req.userId);
    res.json({ orderId: order.id, razorpayOrderId: order.razorpay_order_id, keyId: config.razorpayKeyId,
      totalPaise: order.total_paise, currency: 'INR', status: order.status });
  });
  return router;
}

export function razorpayWebhook(db, config, client = createRazorpayClient(config)) {
  return async (req, res) => {
    if (!client || !config.razorpayWebhookSecret) throw new HttpError(503, 'Webhook is not configured');
    if (!Buffer.isBuffer(req.body) || !validSignature(req.body, req.get('x-razorpay-signature'), config.razorpayWebhookSecret)) {
      throw new HttpError(400, 'Invalid webhook signature');
    }
    let event;
    try { event = JSON.parse(req.body.toString('utf8')); } catch { throw new HttpError(400, 'Invalid webhook payload'); }
    if (event.event === 'payment.captured') {
      const payment = event.payload?.payment?.entity;
      if (!payment?.id || !payment.order_id) throw new HttpError(400, 'Invalid payment event');
      const result = await db.query('SELECT order_id FROM razorpay_orders WHERE razorpay_order_id=$1', [payment.order_id]);
      if (!result.rows.length) throw new HttpError(404, 'Payment order not found');
      const settled = await settle(db, client, await findOrder(db, result.rows[0].order_id), payment.id);
      if (settled.status !== 'paid') throw new HttpError(503, 'Payment capture is not yet confirmed');
    }
    res.json({ ok: true });
  };
}
