import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { config } from '../src/config.js';
import { createApp } from '../src/app.js';
import { migrate, seed } from '../src/db-cli.js';
import { deliverReceipt } from '../src/mail.js';

const origin = 'http://127.0.0.1:5173';
const settings = { ...config, environment: 'test', origin, jwtSecret: 'test-jwt-secret-'.repeat(4), otpSecret: 'test-otp-secret-'.repeat(4) };
const schema = 'test_' + randomUUID().replaceAll('-', '');
let admin, db, app, alice, bob;
const messages = [];
const mailer = { async send(message) { messages.push(message); } };
const post = (agent, path, data = {}) => agent.post('/api' + path).set('Origin', origin).send(data);
const card = { cardId: 'DEMO-1001', validUntil: '2099-12-31', items: [{ productId: 1, quantity: 1 }], expectedTotalPaise: 69900, deliveryAddress: '12 Test Street, Pune' };
const code = () => messages.at(-1).text.match(/\b\d{6}\b/)[0];
async function register(agent, name) {
  const count = messages.length;
  assert.equal((await post(agent, '/auth/register', { name, email: name.toLowerCase() + '@example.com', password: 'test-password-123' })).status, 201);
  assert.equal(messages.length, count);
}
async function waitForMessage(to) {
  for (let n = 0; n < 100; n++) {
    const message = messages.findLast(m => m.to === to && m.subject.includes('password'));
    if (message) return message;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw new Error('Reset email was not delivered');
}
async function clearCooldown() {
  await db.query("UPDATE payment_code_sends SET created_at=now()-interval '61 seconds'");
  await db.query("UPDATE payment_intents SET sent_at=now()-interval '61 seconds'");
}
before(async () => {
  if (!config.testDatabaseUrl) throw new Error('Set TEST_DATABASE_URL to a dedicated PostgreSQL test database');
  admin = new pg.Pool({ connectionString: config.testDatabaseUrl });
  await admin.query('CREATE SCHEMA ' + schema);
  db = new pg.Pool({ connectionString: config.testDatabaseUrl, options: '-c search_path=' + schema });
  await migrate(db); await seed(db);
  app = createApp(db, settings, mailer);
  alice = request.agent(app); bob = request.agent(app);
  await register(alice, 'Alice'); await register(bob, 'Bob');
});
after(async () => {
  if (db) await db.end();
  if (admin) { await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); await admin.end(); }
});
test('catalog, origins, unknown routes, cart merge and item updates', async () => {
  assert.equal((await request(app).get('/api/health')).status, 200);
  assert.equal((await request(app).get('/api/products')).body.products.length, 13);
  assert.equal((await request(app).get('/api/missing')).status, 404);
  assert.equal((await request(app).post('/api/auth/logout').send({})).status, 403);
  const merged = await post(alice, '/cart/merge', { items: [{ productId: 1, quantity: 2 }, { productId: 9999, quantity: 1 }] });
  assert.deepEqual(merged.body.skipped, [9999]);
  assert.equal((await post(alice, '/cart/merge', { items: [{ productId: 1, quantity: 2 }] })).body.items[0].quantity, 2);
  await post(alice, '/cart/items', { productId: 2, quantity: 1 });
  const changed = await alice.patch('/api/cart/items/1').set('Origin', origin).send({ quantity: 3 });
  assert.equal(changed.body.items.length, 2);
  assert.equal((await bob.get('/api/cart')).body.items.length, 0);
  assert.equal((await request(app).get('/api/products/2147483648')).status, 400);
});
test('reject invalid cards and changed totals; registration needs no verification', async () => {
  for (const [cardId, validUntil] of [['DEMO-9999','2099-12-31'],['DEMO-1003','2020-12-31'],['DEMO-1004','2099-12-31'],['DEMO-1005','2099-12-31'],['DEMO-1001','2098-12-31']]) {
    assert.equal((await post(alice, '/payments/intent', { ...card, cardId, validUntil })).status, 400);
  }
  assert.equal((await post(alice, '/payments/intent', { ...card, expectedTotalPaise: 1 })).status, 409);
  const guest = request.agent(app);
  await post(guest, '/auth/register', { name: 'Unverified', email: 'unverified@example.com', password: 'test-password-123' });
  assert.equal((await post(guest, '/auth/verify', { token: 'a'.repeat(64) })).status, 404);
  assert.equal((await post(guest, '/payments/intent', card)).status, 201);
  await post(guest, '/payments/' + (await guest.get('/api/payments/pending')).body.pending.intentId + '/cancel');
});
test('OTP attempts, expiry, ownership, resume, atomic settlement and refund', async () => {
  const created = await post(alice, '/payments/intent', card);
  assert.equal(created.status, 201); assert.equal(created.body.totalPaise, 69900);
  const id = created.body.intentId;
  assert.equal((await alice.get('/api/payments/pending')).body.pending.intentId, id);
  assert.equal((await post(bob, '/payments/' + id + '/verify', { otp: code() })).status, 404);
  assert.equal((await post(alice, '/payments/' + id + '/resend')).status, 429);
  for (let n = 0; n < 5; n++) assert.equal((await post(alice, '/payments/' + id + '/verify', { otp: '000000' })).status, 400);
  assert.equal((await post(alice, '/payments/' + id + '/verify', { otp: code() })).status, 429);
  await clearCooldown();
  await db.query("UPDATE payment_intents SET otp_expires_at=now()-interval '1 second' WHERE id=$1", [id]);
  assert.equal((await post(alice, '/payments/' + id + '/verify', { otp: code() })).status, 400);
  assert.equal((await post(alice, '/payments/' + id + '/resend')).status, 200);
  const otp = code();
  await db.query("UPDATE demo_cards SET balance_paise=1 WHERE id='DEMO-1001'");
  assert.equal((await post(alice, '/payments/' + id + '/verify', { otp })).status, 400);
  await db.query("UPDATE demo_cards SET balance_paise=10000000 WHERE id='DEMO-1001'");
  const results = await Promise.all([post(alice, '/payments/' + id + '/verify', { otp }), post(alice, '/payments/' + id + '/verify', { otp })]);
  assert.deepEqual(results.map(r => r.status), [200,200]);
  assert.equal(results[0].body.transactionId, results[1].body.transactionId);
  assert.equal((await db.query("SELECT balance_paise FROM demo_cards WHERE id='DEMO-1001'")).rows[0].balance_paise, 9930100);
  assert.equal((await alice.get('/api/cart')).body.items[0].quantity, 2);
  assert.equal((await alice.get('/api/payments/pending')).body.pending, null);
  const tx = results[0].body.transactionId;
  assert.equal((await alice.get('/api/transactions/' + tx)).status, 200);
  assert.equal((await bob.get('/api/transactions/' + tx)).status, 404);
  assert.equal(await deliverReceipt(db, mailer), true);
  assert.match(messages.at(-1).text, /Total: ₹699\.00/);
  assert.equal((await post(bob, '/orders/' + created.body.orderId + '/refund')).status, 404);
  assert.equal((await post(alice, '/orders/' + created.body.orderId + '/refund')).status, 200);
  assert.equal((await post(alice, '/orders/' + created.body.orderId + '/refund')).status, 409);
  assert.equal((await db.query('SELECT stock_quantity FROM products WHERE id=1')).rows[0].stock_quantity, 150);
  assert.equal((await post(alice, '/payments/' + id + '/cancel')).status, 409);
});
test('cancellation cannot bypass cooldown and consecutive purchases stay consistent', async () => {
  const cancelled = await post(alice, '/payments/intent', card);
  const id = cancelled.body.intentId, otp = code();
  assert.equal((await post(alice, '/payments/' + id + '/cancel')).status, 200);
  assert.equal((await alice.get('/api/orders?status=cancelled')).body.total, 1);
  assert.equal((await post(alice, '/payments/' + id + '/verify', { otp })).status, 409);
  assert.equal((await post(alice, '/payments/intent', card)).status, 429);
  await clearCooldown();
  const ids = new Set();
  for (let n = 0; n < 15; n++) {
    const intent = await post(alice, '/payments/intent', card);
    assert.equal(intent.status, 201);
    const paid = await post(alice, '/payments/' + intent.body.intentId + '/verify', { otp: code() });
    assert.equal(paid.status, 200); ids.add(paid.body.transactionId);
  }
  assert.equal(ids.size, 15);
  const history = (await alice.get('/api/orders?limit=5&offset=0')).body;
  assert.equal(history.total, 16); assert.equal(history.orders.length, 5);
  assert.equal((await db.query("SELECT balance_paise FROM demo_cards WHERE id='DEMO-1001'")).rows[0].balance_paise, 10000000 - 15 * 69900);
});
test('email failure, retry limit, password reset and session revocation', async () => {
  const original = mailer.send;
  mailer.send = async () => { throw new Error('Simulated SMTP failure'); };
  try {
    assert.equal((await post(alice, '/payments/intent', card)).status, 503);
    assert.equal(await deliverReceipt(db, mailer), true);
    assert.ok((await db.query('SELECT 1 FROM mail_outbox WHERE attempts=1 AND sent_at IS NULL')).rowCount);
  } finally { mailer.send = original; }
  assert.equal((await post(bob, '/auth/forgot-password', { email: 'bob@example.com' })).status, 200);
  const token = (await waitForMessage('bob@example.com')).text.match(/reset=([a-f0-9]{64})/)[1];
  assert.equal((await post(bob, '/auth/reset', { token, password: 'new-test-password' })).status, 200);
  assert.equal((await bob.get('/api/auth/me')).status, 401);
  assert.equal((await post(bob, '/auth/login', { email: 'bob@example.com', password: 'new-test-password' })).status, 200);
  assert.equal((await post(bob, '/auth/logout')).status, 200);
  assert.equal((await bob.get('/api/auth/me')).status, 401);
});
test('stock changes at verification preserve the pending order and return the actual error', async () => {
  const agent = request.agent(app);
  await register(agent, 'StockTester');
  const created = await post(agent, '/payments/intent', card);
  assert.equal(created.status, 201);
  const otp = code();
  await db.query('UPDATE products SET stock_quantity=0 WHERE id=1');
  try {
    const failed = await post(agent, '/payments/' + created.body.intentId + '/verify', { otp });
    assert.equal(failed.status, 409);
    assert.match(failed.body.error, /stock/);
    assert.equal((await agent.get('/api/payments/pending')).body.pending.intentId, created.body.intentId);
    assert.equal((await post(agent, '/payments/' + created.body.intentId + '/cancel')).status, 200);
  } finally { await db.query('UPDATE products SET stock_quantity=150 WHERE id=1'); }
});
test('password changes invalidate outstanding reset links', async () => {
  const agent = request.agent(app);
  await register(agent, 'ResetTester');
  await post(agent, '/auth/forgot-password', { email: 'resettester@example.com' });
  const token = (await waitForMessage('resettester@example.com')).text.match(/reset=([a-f0-9]{64})/)[1];
  assert.equal((await post(agent, '/auth/change-password', { currentPassword: 'test-password-123', password: 'changed-password-123' })).status, 200);
  assert.equal((await post(agent, '/auth/reset', { token, password: 'attacker-password-123' })).status, 400);
});
test('stock levels vary and cart changes respect available quantities', async () => {
  const products = (await request(app).get('/api/products')).body.products;
  assert.ok(products.every(p => p.stock_quantity > 20));
  assert.equal(new Set(products.map(p => p.stock_quantity)).size, products.length);
  const agent = request.agent(app);
  await register(agent, 'CartStock');
  await db.query('UPDATE products SET stock_quantity=3 WHERE id=13');
  try {
    const merged = await post(agent, '/cart/merge', { items: [{ productId: 13, quantity: 8 }] });
    assert.equal(merged.body.items[0].quantity, 3);
    assert.deepEqual(merged.body.adjusted, [13]);
    assert.equal((await post(agent, '/cart/items', { productId: 13, quantity: 1 })).status, 409);
    assert.equal((await agent.patch('/api/cart/items/13').set('Origin', origin).send({ quantity: 4 })).status, 409);
    assert.equal((await agent.patch('/api/cart/items/13').set('Origin', origin).send({ quantity: 2 })).status, 200);
    await db.query('UPDATE products SET stock_quantity=1 WHERE id=13');
    assert.equal((await agent.patch('/api/cart/items/13').set('Origin', origin).send({ quantity: 1 })).status, 200);
  } finally { await db.query('UPDATE products SET stock_quantity=30 WHERE id=13'); }
});
test('password reset cooldown gives the same response without sending another email', async () => {
  const agent = request.agent(app);
  await register(agent, 'Cooldown');
  const first = await post(agent, '/auth/forgot-password', { email: 'cooldown@example.com' });
  await waitForMessage('cooldown@example.com');
  const second = await post(agent, '/auth/forgot-password', { email: 'cooldown@example.com' });
  const unknown = await post(agent, '/auth/forgot-password', { email: 'unknown@example.com' });
  assert.deepEqual(first.body, { ok: true, retryAfterSeconds: 60 });
  assert.deepEqual(second.body, first.body);
  assert.deepEqual(unknown.body, first.body);
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.equal(messages.filter(m => m.to === 'cooldown@example.com').length, 1);
});
test('receipt sending does not hold a database row lock', async () => {
  await db.query("UPDATE mail_outbox SET next_attempt_at=now() WHERE sent_at IS NULL AND failed_at IS NULL");
  let checked = false;
  const checkingMailer = { async send() {
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const row = (await client.query('SELECT id FROM mail_outbox WHERE lease_token IS NOT NULL LIMIT 1 FOR UPDATE NOWAIT')).rows[0];
      assert.ok(row);
      checked = true;
    } finally { await client.query('ROLLBACK'); client.release(); }
  } };
  assert.equal(await deliverReceipt(db, checkingMailer), true);
  assert.equal(checked, true);
});
