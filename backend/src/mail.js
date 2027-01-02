import nodemailer from 'nodemailer';
import { transaction } from './db.js';
import { receiptEmail } from './email-templates.js';
import { randomUUID } from 'node:crypto';

export function createMailer(config) {
  const transport = config.mailMode === 'smtp' ? nodemailer.createTransport({
    host: config.smtpHost, port: config.smtpPort, secure: config.smtpSecure,
    requireTLS: config.environment === 'production' && !config.smtpSecure,
    auth: config.smtpUser ? { user: config.smtpUser, pass: config.smtpPass } : undefined,
    connectionTimeout: 10000, socketTimeout: 15000
  }) : null;
  return {
    async send({ to, subject, text, html }) {
      if (transport) await transport.sendMail({ from: config.mailFrom, to, subject, text, html });
      else console.log(`\n[Development mail] To: ${to}\n${subject}\n${text}\n`);
    }
  };
}
export async function deliverReceipt(db, mailer, origin) {
  const lease = randomUUID();
  const row = await transaction(db, async client => {
    const { rows } = await client.query(`SELECT m.id,m.order_id,m.attempts,u.email,u.name,o.total_paise,p.transaction_id
      FROM mail_outbox m JOIN orders o ON o.id=m.order_id JOIN users u ON u.id=o.user_id
      JOIN payments p ON p.order_id=o.id WHERE m.sent_at IS NULL AND m.failed_at IS NULL AND m.attempts<8 AND m.next_attempt_at<=now()
      AND (m.lease_until IS NULL OR m.lease_until<now())
      ORDER BY m.next_attempt_at LIMIT 1 FOR UPDATE OF m SKIP LOCKED`);
    if (!rows.length) return null;
    await client.query("UPDATE mail_outbox SET lease_token=$2,lease_until=now()+interval '2 minutes' WHERE id=$1", [rows[0].id,lease]);
    return rows[0];
  });
  if (!row) return false;
  try {
    const { rows: items } = await db.query('SELECT name,quantity,unit_paise FROM order_items WHERE order_id=$1 ORDER BY product_id', [row.order_id]);
    await mailer.send({ to: row.email, ...receiptEmail(row, items, origin) });
    await db.query('UPDATE mail_outbox SET sent_at=now(),attempts=attempts+1,lease_token=NULL,lease_until=NULL WHERE id=$1 AND lease_token=$2', [row.id,lease]);
  } catch (error) {
    console.error('Receipt delivery failed', row.id, error.message);
    await db.query("UPDATE mail_outbox SET attempts=attempts+1,failed_at=CASE WHEN attempts+1>=8 THEN now() ELSE NULL END,next_attempt_at=now()+interval '1 minute' * LEAST(60,power(2,LEAST(attempts,6))),lease_token=NULL,lease_until=NULL WHERE id=$1 AND lease_token=$2", [row.id,lease]);
  }
  return true;
}
