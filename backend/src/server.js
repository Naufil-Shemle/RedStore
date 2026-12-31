import { config, validateConfig } from './config.js';
import { pool } from './db.js';
import { createApp } from './app.js';
import { createMailer, deliverReceipt } from './mail.js';
import { createRazorpayClient, reconcileRazorpay } from './razorpay.js';

validateConfig();
await pool.query('SELECT 1 FROM schema_migrations LIMIT 1');
const mailer = createMailer(config);
const razorpay = createRazorpayClient(config);
const app = createApp(pool, config, mailer, { razorpayClient: razorpay });
const server = app.listen(config.port, () => console.log(`API listening on port ${config.port}`));
server.on('error', error => {
  console.error('Unable to listen', error.message);
  clearInterval(timer);
  clearInterval(reconciliationTimer);
  void pool.end().finally(() => { process.exitCode = 1; });
});
let working = false;
let reconciling = false;
async function reconcile() {
  if (reconciling || !razorpay) return;
  reconciling = true;
  try { await reconcileRazorpay(pool, config, razorpay); }
  catch (error) { console.error('Razorpay reconciliation worker failed', error.message); }
  finally { reconciling = false; }
}
async function drain() {
  if (working) return;
  working = true;
  try { for (let n = 0; n < 20 && await deliverReceipt(pool, mailer, config.origin); n++); }
  catch (error) { console.error('Receipt worker failed', error.message); }
  finally { working = false; }
}
const timer = setInterval(drain, 15000);
const reconciliationTimer = setInterval(reconcile, 60000);
reconciliationTimer.unref();
void reconcile();
timer.unref();
void drain();
for (const signal of ['SIGINT','SIGTERM']) process.on(signal, () => {
  clearInterval(timer);
  clearInterval(reconciliationTimer);
  server.close(async () => { await pool.end(); process.exit(0); });
});
