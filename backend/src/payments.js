import { Router } from 'express';
import { z } from 'zod';
import { createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { transaction } from './db.js';
import { requireUser } from './auth.js';
import { HttpError, parse, deliveryAddressSchema } from './http.js';
import { itemsSchema, productRows } from './shop.js';
import { paymentCodeEmail } from './email-templates.js';
import { checkUnresolvedPayment } from './payment-review.js';

const intentSchema = z.object({
  items: itemsSchema.refine(items => items.length > 0, 'Cart is empty'),
  cardId: z.string().trim().regex(/^DEMO-\d{4}$/), validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  expectedTotalPaise: z.number().int().positive(),
  deliveryAddress: deliveryAddressSchema
});
const idSchema = z.string().uuid();
function challenge(config) {
  const otp = String(randomInt(100000, 1000000));
  const salt = randomBytes(24).toString('hex');
  const hash = digest(otp, salt, config);
  return { otp, salt, hash };
}
function digest(otp, salt, config) {
  return createHmac('sha256', config.otpSecret).update(`${salt}:${otp}`).digest('hex');
}
function matches(otp, salt, hash, config) {
  const actual = Buffer.from(digest(otp, salt, config), 'hex');
  const expected = Buffer.from(hash, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
async function checkCard(client, cardId, validUntil, amount, lock = false) {
  const { rows } = await client.query(`SELECT id,valid_until::text,active,balance_paise,valid_until>=CURRENT_DATE AS current
    FROM demo_cards WHERE id=$1 ${lock ? 'FOR UPDATE' : ''}`, [cardId]);
  const card = rows[0];
  if (!card || !card.active) throw new HttpError(400, 'Demo card is missing or inactive');
  if (card.valid_until !== validUntil || !card.current) throw new HttpError(400, 'Demo card validity date is incorrect or expired');
  if (card.balance_paise < amount) throw new HttpError(400, 'Insufficient simulated balance');
  return card;
}
async function sendChallenge(db, mailer, intentId, c, email) {
  try { await mailer.send({ to: email, ...paymentCodeEmail(c.otp) }); }
  catch (error) {
    console.error('Payment code delivery failed', error.message);
    await db.query('UPDATE payment_intents SET otp_expires_at=now() WHERE id=$1 AND otp_hash=$2', [intentId,c.hash]);
    throw new HttpError(503, 'Email could not be sent. Please try checkout again.');
  }
}
async function reserveCode(client, userId, cooldown = true) {
  const counts = (await client.query(`SELECT count(*) FILTER (WHERE created_at>now()-interval '1 hour')::int AS hourly,
    count(*) FILTER (WHERE created_at>now()-interval '60 seconds')::int AS recent FROM payment_code_sends WHERE user_id=$1`, [userId])).rows[0];
  if ((cooldown && counts.recent) || counts.hourly >= 30) throw new HttpError(429, 'Too many codes requested. Wait before trying again.');
  await client.query('INSERT INTO payment_code_sends(id,user_id) VALUES($1,$2)', [randomUUID(),userId]);
}
async function expireOrders(client, userId) {
  await client.query("UPDATE orders SET status='cancelled' WHERE user_id=$1 AND status='pending' AND created_at<=now()-interval '15 minutes' AND id IN (SELECT order_id FROM payment_intents)", [userId]);
}
export function paymentRoutes(db, config, mailer) {
  const router = Router();
  router.use(requireUser(config, db));
  router.get('/pending', async (req, res) => {
    await expireOrders(db, req.userId);
    const row = (await db.query(`SELECT i.id AS "intentId",o.id AS "orderId",o.total_paise AS "totalPaise",i.sent_at AS "sentAt",
      greatest(0,ceil(extract(epoch FROM (i.sent_at+interval '60 seconds'-now()))))::int AS "resendAfterSeconds"
      FROM payment_intents i JOIN orders o ON o.id=i.order_id WHERE o.user_id=$1 AND o.status='pending'
      ORDER BY o.created_at DESC LIMIT 1`, [req.userId])).rows[0];
    res.json({ pending: row || null });
  });
  router.post('/intent', async (req, res) => {
    const input = parse(intentSchema, req.body);
    const c = challenge(config);
    const result = await transaction(db, async client => {
      const user = (await client.query('SELECT email FROM users WHERE id=$1 FOR UPDATE', [req.userId])).rows[0];
      if (!user) throw new HttpError(401, 'Please sign in');
      await checkUnresolvedPayment(client, req.userId, input.items);
      await expireOrders(client, req.userId);
      const pending = await client.query("SELECT 1 FROM orders WHERE user_id=$1 AND status='pending' LIMIT 1", [req.userId]);
      if (pending.rowCount) throw new HttpError(409, 'A payment is already pending. Resume or cancel it first.');
      const cancelled = await client.query(`SELECT 1 FROM orders o JOIN payment_intents i ON i.order_id=o.id
        WHERE o.user_id=$1 AND o.status='cancelled' AND i.sent_at>now()-interval '60 seconds' LIMIT 1`, [req.userId]);
      if (cancelled.rowCount) throw new HttpError(429, 'Wait 60 seconds after cancelling a payment.');
      const products = await productRows(client, input.items);
      const byId = new Map(products.map(p => [p.id,p]));
      const total = input.items.reduce((sum, i) => sum + byId.get(i.productId).price_paise * i.quantity, 0);
      if (total !== input.expectedTotalPaise) throw new HttpError(409, 'Prices changed. Refresh your cart before paying.');
      for (const item of input.items) if (byId.get(item.productId).stock_quantity < item.quantity) throw new HttpError(409, 'Insufficient stock for ' + byId.get(item.productId).name);
      await checkCard(client, input.cardId, input.validUntil, total);
      await reserveCode(client, req.userId, false);
      const orderId = randomUUID(), intentId = randomUUID();
      await client.query("INSERT INTO orders(id,user_id,total_paise,status,delivery_address) VALUES($1,$2,$3,'pending',$4)", [orderId,req.userId,total,input.deliveryAddress]);
      for (const i of input.items) {
        const p = byId.get(i.productId);
        await client.query('INSERT INTO order_items(order_id,product_id,name,image,unit_paise,quantity) VALUES($1,$2,$3,$4,$5,$6)',
          [orderId,p.id,p.name,p.image,p.price_paise,i.quantity]);
      }
      await client.query(`INSERT INTO payment_intents(id,order_id,card_id,otp_hash,otp_salt,otp_expires_at,sent_at)
        VALUES($1,$2,$3,$4,$5,now()+interval '5 minutes',now())`, [intentId,orderId,input.cardId,c.hash,c.salt]);
      return { intentId, orderId, totalPaise: total, email: user.email };
    });
    await sendChallenge(db, mailer, result.intentId, c, result.email);
    res.status(201).json(result);
  });
  router.post('/:id/resend', async (req, res) => {
    const id = parse(idSchema, req.params.id), c = challenge(config);
    const email = await transaction(db, async client => {
      await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [req.userId]);
      await expireOrders(client, req.userId);
      const { rows } = await client.query(`SELECT i.id,o.status,u.email
        FROM payment_intents i JOIN orders o ON o.id=i.order_id JOIN users u ON u.id=o.user_id
        WHERE i.id=$1 AND o.user_id=$2 FOR UPDATE OF i,o`, [id,req.userId]);
      if (!rows.length) throw new HttpError(404, 'Payment intent not found');
      if (rows[0].status !== 'pending') throw new HttpError(409, 'Order is no longer pending');
      await reserveCode(client, req.userId);
      await client.query(`UPDATE payment_intents SET otp_hash=$2,otp_salt=$3,otp_expires_at=now()+interval '5 minutes',sent_at=now(),attempts=0 WHERE id=$1`, [id,c.hash,c.salt]);
      return rows[0].email;
    });
    await sendChallenge(db, mailer, id, c, email);
    res.json({ ok: true, resendAfterSeconds: 60 });
  });
  router.post('/:id/cancel', async (req, res) => {
    const id = parse(idSchema, req.params.id);
    await transaction(db, async client => {
      const { rows } = await client.query(`SELECT o.id,o.status FROM payment_intents i JOIN orders o ON o.id=i.order_id
        WHERE i.id=$1 AND o.user_id=$2 FOR UPDATE OF i,o`, [id,req.userId]);
      if (!rows.length) throw new HttpError(404, 'Payment intent not found');
      if (!['pending','cancelled'].includes(rows[0].status)) throw new HttpError(409, 'Order is no longer pending');
      await client.query("UPDATE orders SET status='cancelled' WHERE id=$1", [rows[0].id]);
      await client.query('UPDATE payment_intents SET otp_expires_at=now() WHERE id=$1', [id]);
    });
    res.json({ ok: true });
  });
  router.post('/:id/verify', async (req, res) => {
    const id = parse(idSchema, req.params.id);
    const { otp } = parse(z.object({ otp: z.string().regex(/^\d{6}$/) }), req.body);
    const result = await transaction(db, async client => {
      await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [req.userId]);
      await expireOrders(client, req.userId);
      const { rows } = await client.query(`SELECT i.*,o.id AS order_id,o.status,o.total_paise,
        i.otp_expires_at<=now() AS expired FROM payment_intents i JOIN orders o ON o.id=i.order_id
        WHERE i.id=$1 AND o.user_id=$2 FOR UPDATE OF i,o`, [id,req.userId]);
      const intent = rows[0];
      if (!intent) throw new HttpError(404, 'Payment intent not found');
      if (intent.status === 'paid') {
        const payment = (await client.query('SELECT transaction_id FROM payments WHERE order_id=$1', [intent.order_id])).rows[0];
        return { orderId: intent.order_id, transactionId: payment.transaction_id, totalPaise: intent.total_paise };
      }
      if (intent.status !== 'pending') throw new HttpError(409, 'Order was cancelled');
      if (intent.expired) throw new HttpError(400, 'Code expired. Request a new code.');
      if (intent.attempts >= 5) throw new HttpError(429, 'Too many attempts. Request a new code.');
      if (!matches(otp, intent.otp_salt, intent.otp_hash, config)) {
        await client.query('UPDATE payment_intents SET attempts=attempts+1 WHERE id=$1', [id]);
        return { invalid: true };
      }
      const card = (await client.query('SELECT valid_until::text FROM demo_cards WHERE id=$1', [intent.card_id])).rows[0];
      await checkCard(client, intent.card_id, card.valid_until, intent.total_paise, true);
      const sum = (await client.query('SELECT sum(unit_paise::bigint*quantity)::text AS total FROM order_items WHERE order_id=$1', [intent.order_id])).rows[0].total;
      if (Number(sum) !== intent.total_paise) throw new HttpError(409, 'Order total mismatch');
      const stock = (await client.query(`SELECT p.id,p.stock_quantity,p.price_paise,i.unit_paise,i.quantity FROM products p JOIN order_items i ON i.product_id=p.id
        WHERE i.order_id=$1 ORDER BY p.id FOR UPDATE OF p`, [intent.order_id])).rows;
      if (stock.some(p => p.price_paise !== p.unit_paise)) throw new HttpError(409, 'Prices changed. Cancel and update your cart.');
      if (stock.some(p => p.stock_quantity < p.quantity)) throw new HttpError(409, 'An item is no longer in stock. Cancel and update your cart.');
      for (const p of stock) await client.query('UPDATE products SET stock_quantity=stock_quantity-$2 WHERE id=$1', [p.id,p.quantity]);
      const transactionId = `TX-${randomUUID().toUpperCase()}`;
      await client.query('UPDATE demo_cards SET balance_paise=balance_paise-$2 WHERE id=$1', [intent.card_id,intent.total_paise]);
      await client.query("UPDATE orders SET status='paid',paid_at=now(),stock_deducted=true WHERE id=$1", [intent.order_id]);
      await client.query('INSERT INTO payments(id,transaction_id,order_id,card_id,amount_paise) VALUES($1,$2,$3,$4,$5)',
        [randomUUID(),transactionId,intent.order_id,intent.card_id,intent.total_paise]);
      await client.query('INSERT INTO mail_outbox(id,order_id) VALUES($1,$2)', [randomUUID(),intent.order_id]);
      await client.query(`DELETE FROM cart_items c USING order_items i WHERE i.order_id=$1 AND c.user_id=$2 AND c.product_id=i.product_id AND c.quantity<=i.quantity`, [intent.order_id,req.userId]);
      await client.query(`UPDATE cart_items c SET quantity=c.quantity-i.quantity FROM order_items i WHERE i.order_id=$1 AND c.user_id=$2 AND c.product_id=i.product_id AND c.quantity>i.quantity`, [intent.order_id,req.userId]);
      return { orderId: intent.order_id, transactionId, totalPaise: intent.total_paise };
    });
    if (result.invalid) throw new HttpError(400, 'Incorrect code');
    res.json(result);
  });
  return router;
}
