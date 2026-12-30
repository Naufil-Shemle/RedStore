import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { config } from '../src/config.js';
import { createApp } from '../src/app.js';
import { migrate, seed } from '../src/db-cli.js';
import { deliverReceipt } from '../src/mail.js';

const origin = 'http://127.0.0.1:5173';
const settings = { ...config, environment: 'test', origin, jwtSecret: 'test-jwt-secret-'.repeat(4), otpSecret: 'test-otp-secret-'.repeat(4) };
const schema = `test_${randomUUID().replaceAll('-', '')}`;
let admin, db, app, alice, bob;
const messages = [];
const mailer = { async send(message) { messages.push(message); } };
const post = (agent, path, data = {}) => agent.post(`/api${path}`).set('Origin', origin).send(data);
const card = { cardId: 'DEMO-1001', validUntil: '2099-12-31', items: [{ productId: 1, quantity: 1 }] };
const code = () => messages.at(-1).text.match(/\b\d{6}\b/)[0];
before(async () => {
  if (!config.testDatabaseUrl) throw new Error('Set TEST_DATABASE_URL to a dedicated PostgreSQL test database');
  admin = new pg.Pool({ connectionString: config.testDatabaseUrl });
  await admin.query(`CREATE SCHEMA ${schema}`);
  db = new pg.Pool({ connectionString: config.testDatabaseUrl, options: `-c search_path=${schema}` });
  await migrate(db); await seed(db);
  app = createApp(db, settings, mailer);
  alice = request.agent(app); bob = request.agent(app);
  assert.equal((await post(alice, '/auth/register', { name: 'Alice', email: 'alice@example.com', password: 'test-password-123' })).status, 201);
  assert.equal((await post(bob, '/auth/register', { name: 'Bob', email: 'bob@example.com', password: 'test-password-123' })).status, 201);
});
after(async () => {
  if (db) await db.end();
  if (admin) { await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); await admin.end(); }
});

test('catalog, session, origin protection and cart', async () => {
  assert.equal((await request(app).get('/api/products')).body.products.length, 13);
  assert.equal((await request(app).get('/api/orders')).status, 401);
  assert.equal((await request(app).post('/api/auth/logout').send({})).status, 403);
  assert.equal((await alice.get('/api/auth/me')).body.user.email, 'alice@example.com');
  const cart = await alice.put('/api/cart').set('Origin', origin).send({ items: [{ productId: 1, quantity: 2 }] });
  assert.equal(cart.status, 200); assert.equal(cart.body.items[0].quantity, 2);
  assert.equal((await bob.get('/api/cart')).body.items.length, 0);
  assert.equal((await alice.put('/api/cart').set('Origin', origin).send({ items: [{ productId: 9999, quantity: 1 }] })).status, 400);
});

test('reject invalid, expired, inactive and underfunded cards', async () => {
  for (const [cardId, validUntil] of [['DEMO-9999','2099-12-31'],['DEMO-1003','2020-12-31'],['DEMO-1004','2099-12-31'],['DEMO-1005','2099-12-31'],['DEMO-1001','2098-12-31']]) {
    assert.equal((await post(alice, '/payments/intent', { ...card, cardId, validUntil })).status, 400);
  }
});

test('OTP limits, expiry, resend, atomic settlement and ownership', async () => {
  const created = await post(alice, '/payments/intent', card);
  assert.equal(created.status, 201); assert.equal(created.body.totalPaise, 5000);
  const id = created.body.intentId;
  assert.equal((await post(bob, `/payments/${id}/verify`, { otp: code() })).status, 404);
  assert.equal((await post(alice, `/payments/${id}/resend`)).status, 429);
  for (let n = 0; n < 5; n++) assert.equal((await post(alice, `/payments/${id}/verify`, { otp: '000000' })).status, 400);
  assert.equal((await post(alice, `/payments/${id}/verify`, { otp: code() })).status, 429);
  await db.query("UPDATE payment_intents SET sent_at=now()-interval '61 seconds',otp_expires_at=now()-interval '1 second' WHERE id=$1", [id]);
  assert.equal((await post(alice, `/payments/${id}/verify`, { otp: code() })).status, 400);
  assert.equal((await post(alice, `/payments/${id}/resend`)).status, 200);
  const otp = code();
  await db.query("UPDATE demo_cards SET balance_paise=1 WHERE id='DEMO-1001'");
  assert.equal((await post(alice, `/payments/${id}/verify`, { otp })).status, 400);
  await db.query("UPDATE demo_cards SET balance_paise=1000000 WHERE id='DEMO-1001'");
  const results = await Promise.all([post(alice, `/payments/${id}/verify`, { otp }), post(alice, `/payments/${id}/verify`, { otp })]);
  assert.deepEqual(results.map(r => r.status), [200,200]);
  assert.equal(results[0].body.transactionId, results[1].body.transactionId);
  assert.equal((await db.query("SELECT balance_paise FROM demo_cards WHERE id='DEMO-1001'")).rows[0].balance_paise, 995000);
  assert.equal((await alice.get('/api/cart')).body.items[0].quantity, 1);
  const tx = results[0].body.transactionId;
  assert.equal((await alice.get(`/api/transactions/${tx}`)).status, 200);
  assert.equal((await bob.get(`/api/transactions/${tx}`)).status, 404);
  assert.equal((await bob.get('/api/orders')).body.orders.length, 0);
  assert.equal(await deliverReceipt(db, mailer), true);
  assert.match(messages.at(-1).text, /Total: ₹50\.00/);
});

test('cancelled intent cannot be paid and fifteen consecutive purchases stay consistent', async () => {
  const cancelled = await post(alice, '/payments/intent', card);
  const id = cancelled.body.intentId, otp = code();
  assert.equal((await post(alice, `/payments/${id}/cancel`)).status, 200);
  assert.equal((await post(alice, `/payments/${id}/verify`, { otp })).status, 409);
  const ids = new Set();
  for (let n = 0; n < 15; n++) {
    const intent = await post(alice, '/payments/intent', card);
    assert.equal(intent.status, 201);
    const paid = await post(alice, `/payments/${intent.body.intentId}/verify`, { otp: code() });
    assert.equal(paid.status, 200); ids.add(paid.body.transactionId);
  }
  assert.equal(ids.size, 15);
  assert.equal((await alice.get('/api/orders')).body.orders.length, 16);
  assert.equal((await db.query("SELECT balance_paise FROM demo_cards WHERE id='DEMO-1001'")).rows[0].balance_paise, 920000);
  assert.equal(Number((await db.query('SELECT count(*) FROM payments')).rows[0].count), 16);
});

test('mail failures expire the challenge and schedule receipt retries', async () => {
  const original = mailer.send;
  mailer.send = async () => { throw new Error('Simulated SMTP failure'); };
  try {
    assert.equal((await post(alice, '/payments/intent', card)).status, 503);
    const expired = await db.query(`SELECT 1 FROM payment_intents WHERE otp_expires_at<=now() AND sent_at<=now()-interval '60 seconds'`);
    assert.ok(expired.rowCount > 0);
    assert.equal(await deliverReceipt(db, mailer), true);
    const retry = await db.query('SELECT 1 FROM mail_outbox WHERE attempts=1 AND sent_at IS NULL AND next_attempt_at>now()');
    assert.equal(retry.rowCount, 1);
  } finally { mailer.send = original; }
});

test('Razorpay verifies ownership, capture and webhook signatures and settles only once', async () => {
  const secret = 'test-api-secret';
  const webhookSecret = 'test-webhook-secret';
  const sign = (body, key) => createHmac('sha256', key).update(body).digest('hex');
  let payment;
  const gateway = {
    orders: {
      async create(input) {
        assert.equal(input.currency, 'INR');
        assert.equal(input.amount, 5000);
        payment = { id: 'pay_Test123', order_id: 'order_Test123', amount: input.amount,
          currency: 'INR', method: 'card', status: 'authorized' };
        return { id: payment.order_id };
      },
      async fetchPayments() { return { items: [payment] }; }
    },
    payments: { async fetch(id) { assert.equal(id, payment.id); return payment; } }
  };
  const gatewayApp = createApp(db, { ...settings, razorpayKeyId: 'rzp_test_Test123',
    razorpayKeySecret: secret, razorpayWebhookSecret: webhookSecret }, mailer, { razorpayClient: gateway });
  const buyer = request.agent(gatewayApp), other = request.agent(gatewayApp);
  assert.equal((await post(buyer, '/auth/login', { email: 'alice@example.com', password: 'test-password-123' })).status, 200);
  assert.equal((await post(other, '/auth/login', { email: 'bob@example.com', password: 'test-password-123' })).status, 200);
  const created = await post(buyer, '/razorpay/orders', { items: [{ productId: 1, quantity: 1 }] });
  assert.equal(created.status, 201);
  const { orderId, razorpayOrderId } = created.body;
  const response = { razorpay_order_id: razorpayOrderId, razorpay_payment_id: payment.id,
    razorpay_signature: sign(`${razorpayOrderId}|${payment.id}`, secret) };
  assert.equal((await post(other, `/razorpay/orders/${orderId}/verify`, response)).status, 404);
  assert.equal((await post(buyer, `/razorpay/orders/${orderId}/verify`, { ...response, razorpay_signature: '0'.repeat(64) })).status, 400);
  assert.equal((await post(buyer, `/razorpay/orders/${orderId}/verify`, response)).body.status, 'pending');
  payment.status = 'captured';
  const raw = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: payment } } });
  const webhook = signature => request(gatewayApp).post('/api/razorpay/webhook')
    .set('Content-Type', 'application/json').set('x-razorpay-signature', signature).send(raw);
  assert.equal((await webhook('0'.repeat(64))).status, 400);
  assert.equal((await webhook(sign(raw, webhookSecret))).status, 200);
  assert.equal((await webhook(sign(raw, webhookSecret))).status, 200);
  const verified = await post(buyer, `/razorpay/orders/${orderId}/verify`, response);
  assert.equal(verified.body.status, 'paid');
  assert.equal((await post(buyer, `/razorpay/orders/${orderId}/check`)).body.transactionId, verified.body.transactionId);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM payments WHERE order_id=$1 AND provider=$2', [orderId, 'razorpay'])).rows[0].n, 1);
});
