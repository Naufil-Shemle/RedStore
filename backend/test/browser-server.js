import pg from 'pg';
import express from 'express';
import { randomUUID, createHmac } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { config } from '../src/config.js';
import { migrate, seed } from '../src/db-cli.js';
import { createApp } from '../src/app.js';

if (!config.testDatabaseUrl) throw new Error('TEST_DATABASE_URL is required');
const schema = 'browser_' + randomUUID().replaceAll('-', '');
const admin = new pg.Pool({ connectionString: config.testDatabaseUrl });
await admin.query('CREATE SCHEMA ' + schema);
const db = new pg.Pool({ connectionString: config.testDatabaseUrl, options: '-c search_path=' + schema });
await migrate(db);
await seed(db);
const messages = [];
const payments = new Map();
let orderNumber = 0;
const gateway = {
  orders: {
    async create(input) { return { id: 'order_Browser' + ++orderNumber, ...input }; },
    async fetchPayments(id) { return { items: [...payments.values()].filter(p => p.order_id === id) }; }
  },
  payments: { async fetch(id) { return payments.get(id); } }
};
const gatewayOrders = new Map();
const createOrder = gateway.orders.create;
gateway.orders.create = async input => {
  const order = await createOrder(input);
  gatewayOrders.set(order.id, order);
  return order;
};
const app = createApp(db, { ...config, environment: 'test', origin: 'http://127.0.0.1:4175',
  jwtSecret: 'browser-test-jwt-'.repeat(4), otpSecret: 'browser-test-otp-'.repeat(4),
  razorpayKeyId: 'rzp_test_Browser', razorpayKeySecret: 'browser-gateway-secret' },
  { async send(message) { messages.push(message); } }, { razorpayClient: gateway });
// This endpoint exists only in the isolated test harness.
app.get('/__test/mail', (req, res) => res.json({ message: messages.filter(m => m.to === req.query.to).at(-1) || null }));
app.use('/__test/payment-age', express.json());
app.post('/__test/payment-age', async (req, res) => {
  await db.query("UPDATE payment_intents SET sent_at=now()-interval '2 minutes' WHERE id=$1", [req.body.id]);
  if (req.body.expire) await db.query("UPDATE orders SET created_at=now()-interval '16 minutes' WHERE id=(SELECT order_id FROM payment_intents WHERE id=$1)", [req.body.id]);
  res.json({ ok: true });
});
app.use('/__test/razorpay', express.json());
app.post('/__test/razorpay/capture', (req, res) => {
  const order = gatewayOrders.get(req.body.orderId);
  if (!order) return res.status(404).json({});
  const id = 'pay_Browser' + order.id.replaceAll('_', '');
  payments.set(id, { id, order_id: order.id, amount: order.amount, currency: 'INR', method: 'card', status: 'captured' });
  const signature = createHmac('sha256', 'browser-gateway-secret').update(order.id + '|' + id).digest('hex');
  res.json({ razorpay_order_id: order.id, razorpay_payment_id: id, razorpay_signature: signature });
});
app.post('/__test/shutdown', (_req, res) => { res.json({ ok: true }); setImmediate(close); });
const dist = fileURLToPath(new URL('../../frontend/dist/', import.meta.url));
app.use(express.static(dist));
app.get('/{*path}', (_req, res) => res.sendFile('index.html', { root: dist }));
const server = app.listen(4175, '127.0.0.1');
let closing = false;
function close() {
  if (closing) return;
  closing = true;
  server.close(async () => {
    await db.end();
    await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
    await admin.end();
    process.exit(0);
  });
}
process.on('SIGTERM', close);
process.on('SIGINT', close);
