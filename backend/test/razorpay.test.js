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
  payments: { async fetch(id) { if (!payments.has(id)) throw new Error('Not found'); return payments.get(id); } }
};
const post = (agent, path, data = {}) => agent.post('/api' + path).set('Origin', origin).send(data);
const cart = [{ productId: 1, quantity: 1 }];
const input = { items: cart, expectedTotalPaise: 69900, deliveryAddress: '12 Test Street, Pune' };
const sign = (body, secret) => createHmac('sha256', secret).update(body).digest('hex');
async function register(agent, email) {
  const response = await post(agent, '/auth/register', { name: 'Test User', email, password: 'test-password-123' });
  assert.equal(response.status, 201);
  await db.query('UPDATE users SET email_verified_at=now() WHERE email=$1', [email]);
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
  assert.equal((await db.query('SELECT stock_quantity FROM products WHERE id=1')).rows[0].stock_quantity, 99);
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
  assert.equal((await bob.get('/api/orders?status=review')).body.total, 1);
  assert.equal((await db.query("SELECT outcome FROM razorpay_payment_events WHERE payment_id='pay_Upi'")).rows[0].outcome, 'review');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM payments WHERE order_id=$1', [order.orderId])).rows[0].n, 0);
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
});
