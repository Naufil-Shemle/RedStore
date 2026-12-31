const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);
const money = paise => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(paise / 100);

function button(label, url) {
  const link = escapeHtml(url);
  return `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:22px 0"><tr><td bgcolor="#d93624" style="border-radius:9px">
    <a href="${link}" style="display:inline-block;padding:14px 24px;color:#ffffff;text-decoration:none;font-size:16px;font-weight:bold">${escapeHtml(label)}</a>
  </td></tr></table>`;
}
function shell(preview, eyebrow, title, content) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
  <body style="margin:0;padding:0;background:#f1f2f5;font-family:Arial,Helvetica,sans-serif;color:#20232c">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(preview)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f1f2f5"><tr><td align="center" style="padding:24px 12px">
    <table role="presentation" width="600" cellspacing="0" cellpadding="0" style="width:100%;max-width:600px;background:#ffffff;border:1px solid #dfe1e6;border-radius:14px">
      <tr><td style="background:#20232c;padding:22px 26px;border-radius:14px 14px 0 0;color:#ffffff;font-size:24px;font-weight:bold">
        <span style="color:#ff604b">RED</span>STORE <span style="font-size:11px;font-weight:normal;color:#c9cbd3"> · SPORTSWEAR</span>
      </td></tr>
      <tr><td style="padding:28px 26px">
        <p style="margin:0 0 10px;color:#b52e20;font-size:12px;letter-spacing:1px;font-weight:bold;text-transform:uppercase">${escapeHtml(eyebrow)}</p>
        <h1 style="margin:0 0 16px;font-size:27px;line-height:1.25;color:#20232c">${escapeHtml(title)}</h1>
        <div style="font-size:16px;line-height:1.6;color:#383b45">${content}</div>
      </td></tr>
      <tr><td style="padding:18px 26px;border-top:1px solid #e3e4e9;color:#626672;font-size:12px;line-height:1.5">
        RedStore · Sportswear<br>Automated message. Please do not share verification links or codes.
      </td></tr>
    </table>
  </td></tr></table></body></html>`;
}
export function accountEmail(purpose, url) {
  const verify = purpose === 'verify';
  const title = verify ? 'Verify your email address' : 'Reset your password';
  const action = verify ? 'Verify email address' : 'Reset password';
  const description = verify ? 'Confirm this email address to finish setting up your RedStore account.' : 'Use the link below to choose a new password for your RedStore account.';
  const content = `<p style="margin:0 0 12px">${description}</p>${button(action, url)}
    <p style="margin:0 0 12px">This link expires in 30 minutes. If you did not request this, you can ignore this email.</p>
    <p style="margin:18px 0 4px;color:#626672;font-size:13px">If the button does not open, copy this link into your browser</p>
    <p style="margin:0;word-break:break-all;font-size:13px"><a href="${escapeHtml(url)}" style="color:#b52e20">${escapeHtml(url)}</a></p>`;
  return { subject: verify ? 'Verify your RedStore email' : 'Reset your RedStore password',
    text: 'Open this link within 30 minutes: ' + url, html: shell(title, 'Account security', title, content) };
}
export function paymentCodeEmail(otp) {
  const content = `<p style="margin:0 0 16px">Enter this code on the RedStore payment verification page.</p>
    <div style="background:#fff2ef;border:1px solid #f3c4bb;border-radius:10px;padding:18px;text-align:center;color:#a62619;font-size:32px;letter-spacing:6px;font-weight:bold;font-family:Arial,Helvetica,sans-serif">${escapeHtml(otp)}</div>
    <p style="margin:16px 0 0">This code expires in 5 minutes. Never share it with anyone. If you did not start this payment, ignore this email.</p>`;
  return { subject: 'Your RedStore payment code', text: `Your demo payment code is ${otp}. It expires in 5 minutes.`,
    html: shell('Your payment verification code', 'Simulated payment', 'Confirm your payment', content) };
}
export function receiptEmail(row, items, origin) {
  const lines = items.map(i => `${i.name} × ${i.quantity} — ${money(i.unit_paise * i.quantity)}`);
  const rows = items.map(i => `<tr><td style="padding:10px 0;border-bottom:1px solid #e3e4e9">${escapeHtml(i.name)} × ${escapeHtml(i.quantity)}</td>
    <td align="right" style="padding:10px 0;border-bottom:1px solid #e3e4e9;white-space:nowrap">${escapeHtml(money(i.unit_paise * i.quantity))}</td></tr>`).join('');
  const content = `<p style="margin:0 0 14px">Hello ${escapeHtml(row.name)}, your payment is confirmed.</p>
    <p style="margin:0;color:#626672;font-size:13px;word-break:break-all">Order ${escapeHtml(row.order_id)}<br>Transaction ${escapeHtml(row.transaction_id)}</p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:16px;font-size:14px">${rows}
      <tr><td style="padding:14px 0;font-weight:bold">Total paid</td><td align="right" style="font-weight:bold">${escapeHtml(money(row.total_paise))}</td></tr>
    </table>${origin ? button('View purchase history', origin + '/history') : ''}`;
  return { subject: 'RedStore receipt ' + row.transaction_id,
    text: `Hello ${row.name},\nPayment confirmed.\nOrder: ${row.order_id}\nTransaction: ${row.transaction_id}\n` + lines.join('\n') + `\nTotal: ${money(row.total_paise)}`,
    html: shell('Payment confirmed', 'Purchase receipt', 'Payment successful', content) };
}
