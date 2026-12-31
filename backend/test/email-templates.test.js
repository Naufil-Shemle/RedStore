import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountEmail, paymentCodeEmail, receiptEmail } from '../src/email-templates.js';

test('account emails contain accessible links and plain text fallbacks', () => {
  const url = 'http://127.0.0.1:5173/account?verify=abc&source=email';
  const email = accountEmail('verify', url);
  assert.ok(email.text.includes(url));
  assert.match(email.html, /Verify email address/);
  assert.match(email.html, /verify=abc&amp;source=email/);
  assert.match(accountEmail('reset', url).html, /Reset password/);
});
test('payment code and receipt remain readable and escape dynamic content', () => {
  const code = paymentCodeEmail('123456');
  assert.match(code.html, /123456/);
  assert.match(code.text, /123456/);
  const receipt = receiptEmail({ name: '<script>alert(1)</script>', order_id: 'order', transaction_id: 'TX-1', total_paise: 69900 },
    [{ name: '<img src=x>', quantity: 1, unit_paise: 69900 }], 'https://store.example');
  assert.doesNotMatch(receipt.html, /<script>|<img src=x>/);
  assert.match(receipt.html, /&lt;img src=x&gt;/);
  assert.match(receipt.html, /https:\/\/store\.example\/history/);
  assert.match(receipt.text, /Total: ₹699\.00/);
});
