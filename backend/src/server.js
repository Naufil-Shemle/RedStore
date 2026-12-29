import { config, validateConfig } from './config.js';
import { pool } from './db.js';
import { createApp } from './app.js';
import { createMailer, deliverReceipt } from './mail.js';

validateConfig();
await pool.query('SELECT 1 FROM schema_migrations LIMIT 1');
const mailer = createMailer(config);
const app = createApp(pool, config, mailer);
const server = app.listen(config.port, () => console.log(`API listening on port ${config.port}`));
let working = false;
async function drain() {
  if (working) return;
  working = true;
  try { for (let n = 0; n < 20 && await deliverReceipt(pool, mailer); n++); }
  catch (error) { console.error('Receipt worker failed', error.message); }
  finally { working = false; }
}
const timer = setInterval(drain, 15000);
timer.unref();
void drain();
for (const signal of ['SIGINT','SIGTERM']) process.on(signal, () => {
  clearInterval(timer);
  server.close(async () => { await pool.end(); process.exit(0); });
});
