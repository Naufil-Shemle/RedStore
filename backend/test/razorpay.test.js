import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { config } from '../src/config.js';
import { createApp } from '../src/app.js';
import { migrate, seed } from '../src/db-cli.js';
import { razorpayEnabled, reconcileRazorpay } from '../src/razorpay.js';

const origin = 'http://127.0.0.1:5173';
const settings = { ...config, environment: 'test', origin, jwtSecret: 'jwt-test-'.repeat(5), otpSecret: 'otp-test-'.repeat(5),
  razorpayKeyId: 'rzp_test_Fake123', razorpayKeySecret: 'test-secret', razorpayWebhookSecret: 'webhook-secret' };
const schema = 'test_' + randomUUID().replaceAll('-', '');
const payments = new Map(), orders = new Map();
let admin, db, app, alice, bob, counter = 0;
const gateway = {
  orders: {
    async create(input) { const id = 'order_Test' + ++counter; orders.set(id, input); return { id }; },
    async fetchPayments(id) { return { items: [...payments.values()].filter(p => p.order_id === id) }; }
  },
  payments: {
    async fetch(id) { if (!payments.has(id)) throw new Error('Not found'); return payments.get(id); },
    async fetchMultipleRefund(id) {
      const payment = payments.get(id);
      return { items: payment?.amount_refunded ? [{ id: 'rfnd_' + id, payment_id: id, amount: payment.amount_refunded, status: 'processed' }] : [] };
    }
  }
};
const post = (agent, path, data = {}) => agent.post('/api' + path).set('Origin', origin).send(data);
const cart = [{ productId: 1, quantity: 1 }];
const input = { items: cart, expectedTotalPaise: 69900, deliveryAddress: '12 Test Street, Pune' };
const sign = (body, secret) => createHmac('sha256', secret).update(body).digest('hex');
async function resolveReview(agent, order, id) {
  const payment = payments.get(id);
  payment.status = 'refunded'; payment.amount_refunded = payment.amount;
  assert.equal((await post(agent, '/razorpay/orders/' + order.orderId + '/check')).status, 200);
}
async function register(agent, email) {
  const response = await post(agent, '/auth/register', { name: 'Test User', email, password: 'test-password-123' });
  assert.equal(response.status, 201);
}
function capture(order, id, extra = {}) {
  const payment = { id, order_id: order.razorpayOrderId, amount: order.totalPaise, currency: 'INR', method: 'card', status: 'captured', ...extra };
  payments.set(id, payment); return payment;
}
function response(order, paymentId) {
  return { razorpay_order_id: order.razorpayOrderId, razorpay_payment_id: paymentId,
    razorpay_signature: sign(order.razorpayOrderId + '|' + paymentId, settings.razorpayKeySecret) };
}
before(async () => {
  if (!config.testDatabaseUrl) throw new Error('TEST_DATABASE_URL required');
  admin = new pg.Pool({ connectionString: config.testDatabaseUrl });
  await admin.query('CREATE SCHEMA ' + schema);
  db = new pg.Pool({ connectionString: config.testDatabaseUrl, options: '-c search_path=' + schema });
  await migrate(db); await seed(db);
  app = createApp(db, settings, { async send() {} }, { razorpayClient: gateway });
  alice = request.agent(app); bob = request.agent(app);
  await register(alice, 'alice@example.com'); await register(bob, 'bob@example.com');
});
after(async () => {
  if (db) await db.end();
  if (admin) { await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); await admin.end(); }
});
test('test keys only, server totals and saved cart recovery', async () => {
  assert.equal(razorpayEnabled({ ...settings, razorpayKeyId: 'rzp_live_abc' }), false);
  assert.equal((await post(alice, '/razorpay/orders', { ...input, expectedTotalPaise: 1 })).status, 409);
  await post(alice, '/cart/items', { productId: 1, quantity: 1 });
  const created = await post(alice, '/razorpay/orders', input);
  assert.equal(created.status, 201);
  const order = created.body;
  assert.equal((await bob.get('/api/razorpay/orders/' + order.orderId)).status, 404);
  assert.equal((await post(alice, '/razorpay/orders', input)).status, 409);
  await db.query("UPDATE orders SET created_at=now()-interval '20 minutes' WHERE id=$1", [order.orderId]);
  await alice.get('/api/payments/pending');
  assert.equal((await alice.get('/api/razorpay/pending')).body.pending.orderId, order.orderId);
  assert.equal((await post(alice, '/razorpay/orders/' + order.orderId + '/resume', { items: [{ productId: 1, quantity: 2 }] })).status, 409);
  assert.equal((await post(alice, '/razorpay/orders/' + order.orderId + '/resume', { items: cart })).status, 200);
  capture(order, 'pay_First');
  assert.equal((await post(alice, '/razorpay/orders/' + order.orderId + '/verify', { ...response(order, 'pay_First'), razorpay_signature: '0'.repeat(64) })).status, 400);
  assert.equal((await post(bob, '/razorpay/orders/' + order.orderId + '/verify', response(order, 'pay_First'))).status, 404);
  const results = await Promise.all([1,2].map(() => post(alice, '/razorpay/orders/' + order.orderId + '/verify', response(order, 'pay_First'))));
  assert.deepEqual(results.map(r => r.body.status), ['paid','paid']);
  assert.equal(results[0].body.transactionId, results[1].body.transactionId);
  assert.equal((await alice.get('/api/cart')).body.items.length, 0);
  assert.equal((await db.query('SELECT stock_quantity FROM products WHERE id=1')).rows[0].stock_quantity, 149);
  assert.equal((await alice.get('/api/transactions/' + results[0].body.transactionId)).body.order.provider, 'razorpay');
});
test('signed webhooks record duplicates and non-card captures for review', async () => {
  const order = (await post(bob, '/razorpay/orders', input)).body;
  const payment = capture(order, 'pay_Upi', { method: 'upi' });
  const raw = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: payment } } });
  const webhook = signature => request(app).post('/api/razorpay/webhook').set('Content-Type', 'application/json')
    .set('x-razorpay-signature', signature).send(raw);
  assert.equal((await webhook('0'.repeat(64))).status, 400);
  assert.equal((await webhook(sign(raw, settings.razorpayWebhookSecret))).status, 200);
  assert.equal((await webhook(sign(raw, settings.razorpayWebhookSecret))).status, 200);
  assert.equal((await bob.get('/api/orders?status=review')).status, 400);
  assert.equal((await bob.get('/api/orders')).body.total, 0);
  assert.equal((await db.query('SELECT status FROM orders WHERE id=$1', [order.orderId])).rows[0].status, 'review');
  assert.equal((await db.query("SELECT outcome FROM razorpay_payment_events WHERE payment_id='pay_Upi'")).rows[0].outcome, 'review');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM payments WHERE order_id=$1', [order.orderId])).rows[0].n, 0);
  const review = (await bob.get('/api/orders?status=transactions')).body.orders.find(o => o.order_id === order.orderId);
  assert.equal(review.status, 'payment_review');
  assert.equal((await bob.get('/api/transactions/' + review.transaction_id)).status, 200);
  assert.equal((await alice.get('/api/transactions/' + review.transaction_id)).status, 404);
  assert.equal((await post(bob, '/razorpay/orders', input)).status, 409);
  assert.equal((await post(bob, '/payments/intent', { ...input, cardId: 'DEMO-1001', validUntil: '2099-12-31' })).status, 409);
  await resolveReview(bob, order, 'pay_Upi');
  assert.equal((await bob.get('/api/transactions/' + review.transaction_id)).body.order.status, 'refunded');
});
test('late capture after cancellation and duplicate captures never fulfill twice', async () => {
  const order = (await post(bob, '/razorpay/orders', input)).body;
  assert.equal((await post(bob, '/razorpay/orders/' + order.orderId + '/cancel')).body.status, 'cancelled');
  capture(order, 'pay_Late');
  await db.query('UPDATE razorpay_orders SET last_checked_at=NULL WHERE order_id=$1', [order.orderId]);
  await reconcileRazorpay(db, settings, gateway);
  assert.equal((await db.query("SELECT outcome FROM razorpay_payment_events WHERE payment_id='pay_Late'")).rows[0].outcome, 'review');
  const first = (await db.query("SELECT order_id FROM razorpay_payment_events WHERE payment_id='pay_First'")).rows[0].order_id;
  const saved = (await alice.get('/api/razorpay/orders/' + first)).body;
  capture(saved, 'pay_Duplicate');
  const checked = await post(alice, '/razorpay/orders/' + first + '/check');
  assert.equal(checked.body.status, 'paid');
  assert.equal((await db.query("SELECT outcome FROM razorpay_payment_events WHERE payment_id='pay_Duplicate'")).rows[0].outcome, 'review');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM payments WHERE order_id=$1', [first])).rows[0].n, 1);
  await resolveReview(bob, order, 'pay_Late');
  await resolveReview(alice, saved, 'pay_Duplicate');
});
test('slow gateway does not hold user or product locks; outage permits local cancellation', async () => {
  const create = gateway.orders.create;
  let release, entered;
  const started = new Promise(resolve => { entered = resolve; });
  gateway.orders.create = async input => {
    entered();
    await new Promise(resolve => { release = resolve; });
    return create(input);
  };
  const requestPromise = post(alice, '/razorpay/orders', input).then(response => response);
  await started;
  const tx = await db.connect();
  try {
    await tx.query('BEGIN');
    await tx.query("SELECT id FROM users WHERE email='alice@example.com' FOR UPDATE NOWAIT");
    await tx.query('SELECT id FROM products WHERE id=1 FOR UPDATE NOWAIT');
  } finally {
    await tx.query('ROLLBACK'); tx.release(); release(); gateway.orders.create = create;
  }
  const created = await requestPromise;
  assert.equal(created.status, 201);
  const fetch = gateway.orders.fetchPayments;
  gateway.orders.fetchPayments = async () => { throw new Error('Offline'); };
  try {
    const cancelled = await post(alice, '/razorpay/orders/' + created.body.orderId + '/cancel');
    assert.equal(cancelled.body.status, 'cancelled');
    assert.equal(cancelled.body.gatewayUnconfirmed, true);
  } finally { gateway.orders.fetchPayments = fetch; }
});
test('processed test refunds synchronize once and preserve transaction lookup', async () => {
  const first = (await db.query("SELECT order_id FROM razorpay_payment_events WHERE payment_id='pay_First'")).rows[0].order_id;
  const payment = payments.get('pay_First');
  payment.status = 'refunded'; payment.amount_refunded = payment.amount;
  gateway.payments.fetchMultipleRefund = async () => ({ items: [
    { id: 'rfnd_Test', payment_id: 'pay_First', amount: payment.amount, status: 'processed' }
  ] });
  const before = (await db.query('SELECT stock_quantity FROM products WHERE id=1')).rows[0].stock_quantity;
  const txId = (await db.query('SELECT transaction_id FROM payments WHERE order_id=$1', [first])).rows[0].transaction_id;
  for (let n = 0; n < 2; n++) {
    const checked = await post(alice, '/razorpay/orders/' + first + '/check');
    assert.equal(checked.body.status, 'refunded');
  }
  assert.equal((await db.query('SELECT stock_quantity FROM products WHERE id=1')).rows[0].stock_quantity, before + 1);
  assert.equal((await alice.get('/api/transactions/' + txId)).body.order.status, 'refunded');
});
test('partial refunds remain in purchase history and transactions', async () => {
  const order = (await post(bob, '/razorpay/orders', input)).body;
  const payment = capture(order, 'pay_Partial');
  const confirmed = await post(bob, '/razorpay/orders/' + order.orderId + '/verify', response(order, payment.id));
  assert.equal(confirmed.body.status, 'paid');
  payment.amount_refunded = 10000;
  gateway.payments.fetchMultipleRefund = async id => ({ items: id === payment.id
    ? [{ id: 'rfnd_Partial', payment_id: id, amount: 10000, status: 'processed' }] : [] });
  const checked = await post(bob, '/razorpay/orders/' + order.orderId + '/check');
  assert.equal(checked.body.status, 'review');
  for (const status of ['completed', 'transactions']) {
    const record = (await bob.get('/api/orders?status=' + status)).body.orders.find(o => o.order_id === order.orderId);
    assert.equal(record.status, 'review');
    assert.equal(record.refunded_paise, 10000);
    assert.equal(record.delivery_address, input.deliveryAddress);
  }
  const record = (await bob.get('/api/transactions/' + confirmed.body.transactionId)).body.order;
  assert.equal(record.refunded_paise, 10000);
});
