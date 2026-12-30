import nodemailer from 'nodemailer';
import { randomUUID } from 'node:crypto';
import { transaction } from './db.js';

export function createMailer(config) {
  const transport = config.mailMode === 'smtp' ? nodemailer.createTransport({
    host: config.smtpHost, port: config.smtpPort, secure: config.smtpSecure,
    requireTLS: config.environment === 'production' && !config.smtpSecure,
    auth: config.smtpUser ? { user: config.smtpUser, pass: config.smtpPass } : undefined,
    connectionTimeout: 10000, socketTimeout: 15000
  }) : null;
  return {
    async send({ to, subject, text }) {
      if (transport) await transport.sendMail({ from: config.mailFrom, to, subject, text });
      else console.log(`\n[Development mail] To: ${to}\n${subject}\n${text}\n`);
    }
  };
}
export async function deliverReceipt(db, mailer) {
  return transaction(db, async client => {
    const { rows } = await client.query(`SELECT m.id,m.order_id,m.attempts,u.email,u.name,o.total_paise,p.transaction_id
      FROM mail_outbox m JOIN orders o ON o.id=m.order_id JOIN users u ON u.id=o.user_id
      JOIN payments p ON p.order_id=o.id WHERE m.sent_at IS NULL AND m.next_attempt_at<=now()
      ORDER BY m.next_attempt_at LIMIT 1 FOR UPDATE OF m SKIP LOCKED`);
    if (!rows.length) return false;
    const row = rows[0];
    const items = (await client.query('SELECT name,quantity,unit_paise FROM order_items WHERE order_id=$1 ORDER BY product_id', [row.order_id])).rows;
    const money = paise => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100);
    try {
      await mailer.send({ to: row.email, subject: `RedStore receipt ${row.transaction_id}`, text:
        `Hello ${row.name},\nPayment confirmed.\nOrder: ${row.order_id}\nTransaction: ${row.transaction_id}\n` +
        items.map(i => `${i.name} × ${i.quantity} — ${money(i.unit_paise * i.quantity)}`).join('\n') + `\nTotal: ${money(row.total_paise)}` });
      await client.query('UPDATE mail_outbox SET sent_at=now(),attempts=attempts+1 WHERE id=$1', [row.id]);
    } catch (error) {
      console.error('Receipt delivery failed', row.id, error.message);
      await client.query("UPDATE mail_outbox SET attempts=attempts+1,next_attempt_at=now()+interval '1 minute' * LEAST(60,power(2,LEAST(attempts,6))) WHERE id=$1", [row.id]);
    }
    return true;
  });
}
