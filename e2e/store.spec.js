import { test, expect } from '@playwright/test';

test('responsive storefront and simulated purchase', async ({ page, request }) => {
  const email = 'browser-' + Date.now() + '@example.com';
  const initialStock = (await (await request.get('/api/products/1')).json()).product.stock_quantity;
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/');
  await expect(page.getByText('Give Your Workout')).toBeVisible();
  await page.getByRole('button', { name: /switch to dark/i }).click();
  await page.goto('/products/1');
  await page.getByRole('button', { name: 'Add to Cart' }).click();
  await page.getByRole('link', { name: /buy now/i }).click();
  await expect(page.getByRole('heading', { name: 'Sign in to complete your order' })).toBeVisible();
  await page.getByRole('link', { name: 'Create account' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Browser Tester');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('browser-password-123');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('heading', { name: 'Give Your Workout New Style' })).toBeVisible();
  await page.goto('/checkout');
  await page.getByLabel('Delivery address').fill('12 Test Street, Pune');
  await page.getByRole('button', { name: /continue to payment/i }).click();
  await page.getByLabel('Demo card ID').fill('DEMO-1001');
  await page.getByLabel('Valid until').fill('2099-12-31');
  await page.getByRole('button', { name: 'Send email code' }).click();
  await expect(page.getByRole('heading', { name: 'Verify Payment' })).toBeVisible();
  await page.reload();
  const otpMail = await (await request.get('/__test/mail?to=' + encodeURIComponent(email))).json();
  const otp = otpMail.message.text.match(/\b\d{6}\b/)[0];
  await page.getByLabel('Email code').fill(otp);
  await page.getByRole('button', { name: 'Confirm payment' }).click();
  await expect(page.getByRole('heading', { name: 'Payment Successful' })).toBeVisible();
  await page.getByRole('link', { name: 'Purchase History', exact: true }).click();
  await expect(page.getByText('Red Printed T-Shirt')).toBeVisible();
  await page.goto('/products/1');
  await expect(page.getByText((initialStock - 1) + ' available')).toBeVisible();
  await page.goto('/account');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.goto('/history');
  await expect(page.getByRole('heading', { name: 'Sign in to view your purchases' })).toBeVisible();
  await page.getByRole('link', { name: 'Login', exact: true }).click();
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('browser-password-123');
  await page.locator('form').getByRole('button', { name: 'Login', exact: true }).click();
  await expect(page).toHaveURL('/');
});
test('expired payment resend returns to payment selection', async ({ page }) => {
  const headers = { Origin: 'http://127.0.0.1:4175' };
  const email = 'expired-' + Date.now() + '@example.com';
  const registered = await page.request.post('/api/auth/register', { headers, data: { name: 'Expiry Tester', email, password: 'browser-password-123' } });
  expect(registered.status()).toBe(201);
  await page.request.post('/api/cart/items', { headers, data: { productId: 1, quantity: 1 } });
  const created = await page.request.post('/api/payments/intent', { headers, data: {
    items: [{ productId: 1, quantity: 1 }], expectedTotalPaise: 69900, deliveryAddress: '12 Test Street, Pune',
    cardId: 'DEMO-1001', validUntil: '2099-12-31'
  } });
  expect(created.status()).toBe(201);
  const { intentId } = await created.json();
  await page.request.post('/__test/payment-age', { data: { id: intentId } });
  await page.goto('/verify');
  await expect(page.getByRole('button', { name: 'Resend code' })).toBeEnabled();
  await page.request.post('/__test/payment-age', { data: { id: intentId, expire: true } });
  await page.getByRole('button', { name: 'Resend code' }).click();
  await expect(page).toHaveURL('/payment');
  await expect(page.getByText('This payment has expired or was cancelled. Start a new payment.')).toBeVisible();
});
test('password reset explains the cooldown', async ({ page }) => {
  await page.goto('/account');
  await page.getByRole('button', { name: 'Forgot password?' }).click();
  await page.getByLabel('Email address').fill('unknown@example.com');
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByRole('status')).toContainText('Wait at least 60 seconds');
  await expect(page.getByRole('button', { name: /Send again in/ })).toBeDisabled();
});
