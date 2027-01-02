import { Router } from 'express';
import Razorpay from 'razorpay';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { transaction } from './db.js';
import { requireUser } from './auth.js';
import { HttpError, parse, deliveryAddressSchema } from './http.js';
import { itemsSchema, productRows } from './shop.js';
import { checkUnresolvedPayment } from './payment-review.js';

export function razorpayEnabled(config) {
  return /^rzp_test_[A-Za-z0-9]+$/.test(config.razorpayKeyId || '') &&
    Boolean(config.razorpayKeySecret && !/your_|replace|placeholder/i.test(config.razorpayKeySecret));
}
export function createRazorpayClient(config) {
  return razorpayEnabled(config) ? new Razorpay({ key_id: config.razorpayKeyId, key_secret: config.razorpayKeySecret }) : null;
}
export function validSignature(body, signature, secret) {
  if (!secret || typeof signature !== 'string' || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  return timingSafeEqual(createHmac('sha256', secret).update(body).digest(), Buffer.from(signature, 'hex'));
}
async function gatewayCall(fn) {
  let timer;
  try {
    return await Promise.race([fn(), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Gateway timeout')), 12000);
    })]);
  } catch (error) {
    console.error('Razorpay Test Mode request failed', error.statusCode || error.code || 'gateway error');
    throw new HttpError(502, 'Razorpay could not be reached. Please check payment status before retrying.');
  } finally { clearTimeout(timer); }
}
async function findOrder(db, id, userId) {
  const result = await db.query(`SELECT o.*,r.razorpay_order_id,r.razorpay_payment_id,r.gateway_key_id FROM orders o
    JOIN razorpay_orders r ON r.order_id=o.id WHERE o.id=$1${userId ? ' AND o.user_id=$2' : ''}`,
  userId ? [id,userId] : [id]);
  if (!result.rowCount) throw new HttpError(404, 'Payment order not found');
  return result.rows[0];
}
async function details(db, order, config) {
  const items = (await db.query('SELECT product_id AS "productId",quantity,name,image,unit_paise AS "unitPaise" FROM order_items WHERE order_id=$1 ORDER BY product_id', [order.id])).rows;
  const saved = (await db.query('SELECT transaction_id FROM payments WHERE order_id=$1', [order.id])).rows[0];
  return { orderId: order.id, razorpayOrderId: order.razorpay_order_id, keyId: config.razorpayKeyId,
    totalPaise: order.total_paise, currency: 'INR', status: order.status, items, transactionId: saved?.transaction_id };
}
async function recordCapture(db, client, config, order, paymentId) {
  const payment = await gatewayCall(() => client.payments.fetch(paymentId));
  if (payment.id !== paymentId || payment.order_id !== order.razorpay_order_id) throw new HttpError(409, 'Payment does not belong to this order');
  if (!['captured','refunded'].includes(payment.status)) return { status: 'pending', orderId: order.id };
  return transaction(db, async tx => {
    await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [order.user_id]);
    const locked = (await tx.query(`SELECT o.*,r.razorpay_payment_id FROM orders o JOIN razorpay_orders r ON r.order_id=o.id
      WHERE o.id=$1 FOR UPDATE OF o,r`, [order.id])).rows[0];
    const existing = (await tx.query('SELECT outcome FROM razorpay_payment_events WHERE payment_id=$1', [paymentId])).rows[0];
    if (existing) return { ...await details(tx, { ...locked, razorpay_order_id: order.razorpay_order_id }, config),
      status: existing.outcome === 'review' ? 'review' : locked.status };
    let reason = null;
    if (payment.method !== 'card') reason = 'Non-card capture';
    else if (payment.currency !== 'INR' || payment.amount !== locked.total_paise) reason = 'Amount or currency mismatch';
    else if (locked.status !== 'pending' || locked.razorpay_payment_id) reason = 'Duplicate or late capture';
    let stock = [];
    if (!reason) {
      stock = (await tx.query(`SELECT p.id,p.stock_quantity,i.quantity FROM products p JOIN order_items i ON i.product_id=p.id
        WHERE i.order_id=$1 ORDER BY p.id FOR UPDATE OF p`, [order.id])).rows;
      if (stock.some(p => p.stock_quantity < p.quantity)) reason = 'Stock unavailable after capture';
    }
    await tx.query(`INSERT INTO razorpay_payment_events(payment_id,order_id,amount_paise,currency,method,outcome,reason,transaction_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [paymentId,order.id,payment.amount,payment.currency,payment.method || 'unknown',reason ? 'review' : 'confirmed',reason,reason ? 'TX-' + randomUUID().toUpperCase() : null]);
    if (reason) {
      if (locked.status === 'pending' || locked.status === 'cancelled') await tx.query("UPDATE orders SET status='review' WHERE id=$1", [order.id]);
      console.error('Razorpay capture requires review', order.id, paymentId, reason);
      return { status: 'review', orderId: order.id };
    }
    for (const p of stock) await tx.query('UPDATE products SET stock_quantity=stock_quantity-$2 WHERE id=$1', [p.id,p.quantity]);
    const transactionId = 'TX-' + randomUUID().toUpperCase();
    await tx.query('UPDATE razorpay_orders SET razorpay_payment_id=$2 WHERE order_id=$1', [order.id,paymentId]);
    await tx.query("UPDATE orders SET status='paid',paid_at=now(),stock_deducted=true WHERE id=$1", [order.id]);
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
async function syncRefunds(db, client, order, paymentId) {
  const payment = await gatewayCall(() => client.payments.fetch(paymentId));
  if (payment.order_id !== order.razorpay_order_id || payment.id !== paymentId) throw new HttpError(409, 'Refund does not belong to this order');
  if (!payment.amount_refunded && payment.status !== 'refunded') return;
  const refunds = [];
  for (let skip = 0; ; skip += 100) {
    const page = await gatewayCall(() => client.payments.fetchMultipleRefund(paymentId, { count: 100, skip }));
    refunds.push(...(page.items || []).filter(r => r.status === 'processed' && r.payment_id === paymentId && Number.isSafeInteger(r.amount) && r.amount > 0));
    if ((page.items || []).length < 100) break;
  }
  if (!refunds.length) return;
  await transaction(db, async tx => {
    await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [order.user_id]);
    const locked = (await tx.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE', [order.id])).rows[0];
    const event = (await tx.query("SELECT outcome FROM razorpay_payment_events WHERE payment_id=$1 AND order_id=$2", [paymentId,order.id])).rows[0];
    if (!event) return;
    for (const refund of refunds) await tx.query('INSERT INTO razorpay_refunds(refund_id,payment_id,amount_paise) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [refund.id,paymentId,refund.amount]);
    const total = Number((await tx.query('SELECT coalesce(sum(amount_paise),0)::text AS total FROM razorpay_refunds WHERE payment_id=$1', [paymentId])).rows[0].total);
    if (event.outcome === 'review') {
      if (total > 0 && locked.status === 'review' &&
          total >= Number((await tx.query('SELECT amount_paise FROM razorpay_payment_events WHERE payment_id=$1', [paymentId])).rows[0].amount_paise))
        await tx.query("UPDATE orders SET status='refunded' WHERE id=$1", [order.id]);
      return;
    }
    if (total >= locked.total_paise && locked.status !== 'refunded') {
      if (locked.stock_deducted) {
        await tx.query('SELECT p.id FROM products p JOIN order_items i ON i.product_id=p.id WHERE i.order_id=$1 ORDER BY p.id FOR UPDATE OF p', [order.id]);
        await tx.query('UPDATE products p SET stock_quantity=p.stock_quantity+i.quantity FROM order_items i WHERE i.order_id=$1 AND p.id=i.product_id', [order.id]);
      }
      await tx.query("UPDATE orders SET status='refunded',stock_deducted=false WHERE id=$1", [order.id]);
    } else if (total > 0 && locked.status === 'paid') {
      await tx.query("UPDATE orders SET status='review' WHERE id=$1", [order.id]);
    }
  });
}
async function checkOrder(db, client, config, order) {
  if (!client || (order.gateway_key_id && order.gateway_key_id !== config.razorpayKeyId))
    throw new HttpError(503, 'The original Razorpay test account is unavailable.');
  if (!order.razorpay_order_id) return details(db, order, config);
  const payments = await gatewayCall(() => client.orders.fetchPayments(order.razorpay_order_id));
  for (const p of payments.items || []) {
    if (['captured','refunded'].includes(p.status)) {
      await recordCapture(db, client, config, order, p.id);
      await syncRefunds(db, client, order, p.id);
    }
  }
  const current = await findOrder(db, order.id);
  await db.query('UPDATE razorpay_orders SET last_checked_at=now() WHERE order_id=$1', [order.id]);
  return details(db, current, config);
}
export function razorpayRoutes(db, config, client = createRazorpayClient(config)) {
  const router = Router();
  router.use(requireUser(config, db));
  router.get('/config', (_req, res) => res.json({ enabled: Boolean(client) }));
  router.get('/pending', async (req, res) => {
    const row = (await db.query(`SELECT o.id FROM orders o JOIN razorpay_orders r ON r.order_id=o.id
      WHERE o.user_id=$1 AND o.status='pending' ORDER BY o.created_at DESC LIMIT 1`, [req.userId])).rows[0];
    res.json({ pending: row ? await details(db, await findOrder(db, row.id, req.userId), config) : null });
  });
  router.get('/orders/:id', async (req, res) => {
    const order = await findOrder(db, parse(z.string().uuid(), req.params.id), req.userId);
    res.json(await details(db, order, config));
  });
  router.post('/orders/:id/cancel', async (req, res) => {
    const order = await findOrder(db, parse(z.string().uuid(), req.params.id), req.userId);
    let checked;
    try { checked = await checkOrder(db, client, config, order); }
    catch (error) {
      if (error.status !== 502 && error.status !== 503) throw error;
      // A later capture is recorded for review by reconciliation or the webhook.
      console.warn('Cancelling locally while test gateway is unavailable', order.id);
    }
    if (checked && checked.status !== 'pending') return res.json(checked);
    await transaction(db, async tx => {
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [req.userId]);
      await tx.query("UPDATE orders SET status='cancelled' WHERE id=$1 AND status='pending'", [order.id]);
    });
    res.json({ status: (await findOrder(db, order.id, req.userId)).status, orderId: order.id,
      gatewayUnconfirmed: !checked });
  });
  router.use((_req, _res, next) => client ? next() : next(new HttpError(503, 'Razorpay Test Mode is not configured')));
  router.post('/orders', async (req, res) => {
    const input = parse(z.object({ items: itemsSchema.refine(i => i.length > 0, 'Cart is empty'),
      expectedTotalPaise: z.number().int().positive(), deliveryAddress: deliveryAddressSchema }), req.body);
    const result = await transaction(db, async tx => {
      await tx.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [req.userId]);
      await checkUnresolvedPayment(tx, req.userId, input.items);
      await tx.query("UPDATE orders SET status='cancelled' WHERE user_id=$1 AND status='pending' AND created_at<=now()-interval '15 minutes' AND id IN (SELECT order_id FROM payment_intents)", [req.userId]);
      if ((await tx.query("SELECT 1 FROM orders WHERE user_id=$1 AND status='pending' LIMIT 1", [req.userId])).rowCount)
        throw new HttpError(409, 'A checkout is already pending. Resume or cancel it first.');
      const recent = await tx.query("SELECT count(*)::int AS n FROM razorpay_orders r JOIN orders o ON o.id=r.order_id WHERE o.user_id=$1 AND r.created_at>now()-interval '1 hour'", [req.userId]);
      if (recent.rows[0].n >= 10) throw new HttpError(429, 'Too many Razorpay orders. Try again later.');
      const products = await productRows(tx, input.items, true);
      const byId = new Map(products.map(p => [p.id,p]));
      const total = input.items.reduce((n,i) => n + byId.get(i.productId).price_paise * i.quantity, 0);
      if (!Number.isSafeInteger(total) || total > 2147483647 || total !== input.expectedTotalPaise) throw new HttpError(409, 'Prices changed. Refresh your cart.');
      if (input.items.some(i => byId.get(i.productId).stock_quantity < i.quantity)) throw new HttpError(409, 'An item is out of stock.');
      const id = randomUUID();
      await tx.query("INSERT INTO orders(id,user_id,total_paise,status,delivery_address) VALUES($1,$2,$3,'pending',$4)", [id,req.userId,total,input.deliveryAddress]);
      for (const i of input.items) {
        const p = byId.get(i.productId);
        await tx.query('INSERT INTO order_items(order_id,product_id,name,image,unit_paise,quantity) VALUES($1,$2,$3,$4,$5,$6)', [id,p.id,p.name,p.image,p.price_paise,i.quantity]);
      }
      await tx.query('INSERT INTO razorpay_orders(order_id,gateway_key_id) VALUES($1,$2)', [id,config.razorpayKeyId]);
      return { id, total };
    });
    // Never hold database locks or a pool connection during a gateway request.
    let remote;
    try { remote = await gatewayCall(() => client.orders.create({ amount: result.total, currency: 'INR', receipt: result.id })); }
    catch (error) {
      await db.query("UPDATE orders SET status='cancelled' WHERE id=$1 AND status='pending'", [result.id]);
      throw error;
    }
    await db.query('UPDATE razorpay_orders SET razorpay_order_id=$2 WHERE order_id=$1', [result.id,remote.id]);
    const saved = await findOrder(db, result.id, req.userId);
    if (saved.status !== 'pending') throw new HttpError(409, 'This checkout was cancelled. Please start again.');
    res.status(201).json(await details(db, saved, config));
  });
  router.post('/orders/:id/resume', async (req, res) => {
    const id = parse(z.string().uuid(), req.params.id);
    const items = parse(itemsSchema, req.body?.items);
    const order = await findOrder(db, id, req.userId);
    if (!order.razorpay_order_id) throw new HttpError(409, 'Checkout is still being prepared. Check its status or cancel it.');
    const checked = await checkOrder(db, client, config, order);
    if (checked.status !== 'pending') return res.json(checked);
    const saved = (await db.query('SELECT product_id,quantity FROM order_items WHERE order_id=$1', [id])).rows;
    if (saved.length !== items.length || saved.some(s => !items.some(i => i.productId === s.product_id && i.quantity === s.quantity)))
      throw new HttpError(409, 'Your cart changed. Check and cancel the saved checkout before starting a new one.');
    res.json(checked);
  });
  router.post('/orders/:id/verify', async (req, res) => {
    const id = parse(z.string().uuid(), req.params.id);
    const input = parse(z.object({ razorpay_order_id: z.string(), razorpay_payment_id: z.string().regex(/^pay_[A-Za-z0-9]+$/), razorpay_signature: z.string() }), req.body);
    const order = await findOrder(db, id, req.userId);
    if (input.razorpay_order_id !== order.razorpay_order_id ||
      !validSignature(order.razorpay_order_id + '|' + input.razorpay_payment_id, input.razorpay_signature, config.razorpayKeySecret))
      throw new HttpError(400, 'Invalid payment signature');
    res.json(await recordCapture(db, client, config, order, input.razorpay_payment_id));
  });
  router.post('/orders/:id/check', async (req, res) => {
    const order = await findOrder(db, parse(z.string().uuid(), req.params.id), req.userId);
    res.json(await checkOrder(db, client, config, order));
  });
  return router;
}
export function razorpayWebhook(db, config, client = createRazorpayClient(config)) {
  return async (req, res) => {
    if (!client || !config.razorpayWebhookSecret) throw new HttpError(503, 'Webhook is not configured');
    if (!Buffer.isBuffer(req.body) || !validSignature(req.body, req.get('x-razorpay-signature'), config.razorpayWebhookSecret))
      throw new HttpError(400, 'Invalid webhook signature');
    let event;
    try { event = JSON.parse(req.body.toString('utf8')); } catch { throw new HttpError(400, 'Invalid webhook payload'); }
    if (event.event === 'payment.captured') {
      const p = event.payload?.payment?.entity;
      if (!p?.id || !p.order_id) throw new HttpError(400, 'Invalid payment event');
      const row = (await db.query('SELECT order_id FROM razorpay_orders WHERE razorpay_order_id=$1', [p.order_id])).rows[0];
      const order = row ? await findOrder(db, row.order_id) : await recoverRemoteOrder(db, client, config, p.order_id);
      if (!order) return res.json({ ok: true });
      if (order.gateway_key_id && order.gateway_key_id !== config.razorpayKeyId) throw new HttpError(409, 'Wrong test account');
      await recordCapture(db, client, config, order, p.id);
    }
    if (['refund.processed','refund.created','refund.failed'].includes(event.event)) {
      const paymentId = event.payload?.refund?.entity?.payment_id;
      if (!paymentId) throw new HttpError(400, 'Invalid refund event');
      const row = (await db.query('SELECT order_id FROM razorpay_payment_events WHERE payment_id=$1', [paymentId])).rows[0];
      if (row) {
        const order = await findOrder(db, row.order_id);
        if (order.gateway_key_id && order.gateway_key_id !== config.razorpayKeyId) throw new HttpError(409, 'Wrong test account');
        await syncRefunds(db, client, order, paymentId);
      }
    }
    res.json({ ok: true });
  };
}
async function recoverRemoteOrder(db, client, config, remoteId) {
  const remote = await gatewayCall(() => client.orders.fetch(remoteId));
  if (!z.string().uuid().safeParse(remote.receipt).success) return null;
  const row = (await db.query(`SELECT o.id FROM orders o JOIN razorpay_orders r ON r.order_id=o.id
    WHERE o.id=$1 AND r.razorpay_order_id IS NULL AND r.gateway_key_id=$2
      AND o.total_paise=$3 AND $4='INR'`, [remote.receipt,config.razorpayKeyId,remote.amount,remote.currency])).rows[0];
  if (!row) return null;
  await db.query('UPDATE razorpay_orders SET razorpay_order_id=$2 WHERE order_id=$1 AND razorpay_order_id IS NULL', [row.id,remoteId]);
  return findOrder(db, row.id);
}
export async function reconcileRazorpay(db, config, client) {
  if (!client) return;
  const rows = (await db.query(`SELECT o.id,o.status,o.created_at<now()-interval '24 hours' AS old
    FROM orders o JOIN razorpay_orders r ON r.order_id=o.id
    WHERE (r.gateway_key_id IS NULL OR r.gateway_key_id=$1)
      AND (o.status='pending' OR (o.status IN ('cancelled','paid','review') AND r.created_at>now()-interval '24 hours'))
      AND (r.last_checked_at IS NULL OR r.last_checked_at<now() -
        CASE WHEN o.status='paid' THEN interval '1 hour' ELSE interval '5 minutes' END)
    ORDER BY r.last_checked_at NULLS FIRST LIMIT 10`, [config.razorpayKeyId])).rows;
  for (const row of rows) {
    try {
      let order = await findOrder(db, row.id);
      if (order.gateway_key_id && order.gateway_key_id !== config.razorpayKeyId) continue;
      if (!order.razorpay_order_id) {
        const remote = await gatewayCall(() => client.orders.all({ receipt: order.id, count: 100 }));
        const match = (remote.items || []).find(r => r.receipt === order.id && r.amount === order.total_paise && r.currency === 'INR');
        if (match) order = await recoverRemoteOrder(db, client, config, match.id);
        else {
          if (row.old) await db.query("UPDATE orders SET status='cancelled' WHERE id=$1 AND status='pending'", [row.id]);
          await db.query('UPDATE razorpay_orders SET last_checked_at=now() WHERE order_id=$1', [row.id]);
          continue;
        }
        if (!order) continue;
      }
      const result = await checkOrder(db, client, config, order);
      if (row.old && result.status === 'pending') await db.query("UPDATE orders SET status='cancelled' WHERE id=$1 AND status='pending'", [row.id]);
    } catch (error) {
      console.error('Razorpay reconciliation failed', row.id, error.message);
      await db.query('UPDATE razorpay_orders SET last_checked_at=now() WHERE order_id=$1', [row.id]);
    }
  }
}
