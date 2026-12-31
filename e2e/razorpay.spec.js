import { test, expect } from '@playwright/test';

for (const viewport of [{ width: 1440, height: 900 }, { width: 375, height: 812 }]) {
  test('Razorpay layout and test checkout at ' + viewport.width + 'px', async ({ page }) => {
    await page.setViewportSize(viewport);
    const origin = 'http://127.0.0.1:4175';
    const headers = { Origin: origin };
    const email = 'gateway-' + viewport.width + '-' + Date.now() + '@example.com';
    const registered = await page.request.post('/api/auth/register', { headers, data: { name: 'Gateway Tester', email, password: 'browser-password-123' } });
    expect(registered.status()).toBe(201);
    const mail = await (await page.request.get('/__test/mail?to=' + encodeURIComponent(email))).json();
    const token = mail.message.text.match(/verify=([a-f0-9]{64})/)[1];
    expect((await page.request.post('/api/auth/verify', { headers, data: { token } })).status()).toBe(200);
    await page.request.post('/api/cart/items', { headers, data: { productId: 1, quantity: 1 } });
    await page.route('https://checkout.razorpay.com/**', route => route.fulfill({
      contentType: 'application/javascript',
      body: `window.Razorpay = class {
        constructor(options) { this.options = options; }
        on() {}
        async open() {
          const response = await fetch('/__test/razorpay/capture', { method: 'POST',
            headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orderId: this.options.order_id }) });
          this.options.handler(await response.json());
        }
      };`
    }));
    await page.goto('/checkout');
    await page.getByLabel('Delivery address').fill('12 Test Street, Pune');
    await page.getByRole('button', { name: /continue to payment/i }).click();
    const demo = page.getByRole('heading', { name: 'Demo card payment' });
    const razorpay = page.getByRole('heading', { name: 'Razorpay card payment' });
    await expect(demo).toBeVisible(); await expect(razorpay).toBeVisible();
    const a = await demo.boundingBox(), b = await razorpay.boundingBox();
    if (viewport.width > 800) {
      expect(b.x).toBeGreaterThan(a.x + a.width);
      expect(Math.abs(b.y - a.y)).toBeLessThan(3);
    } else {
      expect(Math.abs(b.x - a.x)).toBeLessThan(3);
      expect(b.y).toBeGreaterThan(a.y);
    }
    await page.getByRole('button', { name: 'Pay by card with Razorpay' }).click();
    await expect(page.getByRole('heading', { name: 'Payment Successful' })).toBeVisible();
    await page.getByRole('link', { name: 'Purchase History', exact: true }).click();
    await expect(page.getByText('Red Printed T-Shirt')).toBeVisible();
  });
}
