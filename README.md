# RedStore

A responsive sportswear storefront with a simulated card gateway and optional Razorpay Test Mode checkout. Built with React, Vite, Express and PostgreSQL. Live Razorpay keys are rejected.

See the [code review follow-up](docs/review-followup.md) for the findings, test coverage and remaining limitations.

## Features

- Product search, category filters, product details and light/dark themes
- Guest cart, account cart and item-level updates across tabs
- Registration, password reset and password change without account email verification
- Demo cards, email codes, stock checks, atomic payments and duplicate protection
- Varied demo inventory, stock-aware cart quantities and refreshed stock after payments and refunds
- Razorpay Test Mode card checkout, signed verification, capture reconciliation and recovery
- Resumable pending checkout, receipts, order history, transaction search and demo refunds

## Requirements

Install Node.js 22 or later, npm, PostgreSQL 16 or 17 and Git. Use a dedicated PostgreSQL user and database. SMTP is optional for local testing.

## Local setup

Run commands from the project root.

### 1. Install dependencies

```powershell
npm ci
npm run setup
```

### 2. Create databases

Connect to PostgreSQL as an administrator using pgAdmin Query Tool or `psql -U postgres -h localhost`. Run the following SQL with your own password.

```sql
CREATE ROLE redstore LOGIN PASSWORD 'choose_a_local_password';
CREATE DATABASE redstore OWNER redstore;
CREATE DATABASE redstore_test OWNER redstore;
```

If these already exist, keep them. Use your PostgreSQL port in the connection URLs, including 5433 if that is your installation's port.

### 3. Configure the backend

```powershell
Copy-Item backend/.env.example backend/.env
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Run the random command twice. Edit `backend/.env` with separate values for `JWT_SECRET` and `OTP_SECRET`. Set `DATABASE_URL` and `TEST_DATABASE_URL` to your databases, password and port. Percent-encode special characters in URL passwords. Never commit this file.

| Variable | Local setting |
| --- | --- |
| `NODE_ENV` | `development` |
| `PORT` | `3000` |
| `APP_ORIGIN` | `http://127.0.0.1:5173` |
| `DATABASE_URL` | `postgresql://redstore:YOUR_PASSWORD@localhost:5433/redstore` |
| `TEST_DATABASE_URL` | `postgresql://redstore:YOUR_PASSWORD@localhost:5433/redstore_test` |
| `MAIL_MODE` | `console` |
| `TRUST_PROXY_HOPS` | `0` for direct local access |

### 4. Migrate and seed

```powershell
npm run db:migrate
npm run db:seed
npm run dev
```

Open http://127.0.0.1:5173. Vite proxies API requests to port 3000. Use the exact configured origin. The health endpoint is available at `/api/health`.

### Test on a phone on your Wi-Fi

The default `127.0.0.1` address only works on the computer running RedStore. For trusted local-network testing, connect your phone and PC to the same Wi-Fi. On Windows, run `ipconfig` and find the IPv4 address of the active Wi-Fi adapter.

In `backend/.env`, set `APP_ORIGIN` to your PC's address. For example, `APP_ORIGIN=http://192.168.1.42:5173`. Replace the example address with your own. Stop the existing server and run

```powershell
npm run dev:lan
```

Open that same address on both devices. If Windows asks, allow Node.js on private networks only. Some Wi-Fi networks block communication between devices.

LAN mode exposes the development frontend to your local network. Use it only on a trusted network. For access from outside your network, deploy behind HTTPS and set `APP_ORIGIN` to the public HTTPS address. Restore the loopback origin and use `npm run dev` when testing only on the PC.

Migrations are tracked in `schema_migrations`. Back up an existing database before upgrading. Migration 006 corrects names, images, categories and prices for the 13 seeded product IDs. It preserves orders and card balances. Seeding also updates these catalog entries and inserts missing demo cards. Existing balances are preserved. Migration 010 removes account email verification and invalidates old verification links. Existing accounts can sign in and pay without verifying their email. Run `npm run db:migrate` after updating.

Migration 011 assigns varied stock to legacy products still at the default of 100 with no order history. Products with order history or a different stock level are preserved. New seeded products start with quantities from 30 to 180. Seeding again preserves existing stock. A product with a manually set quantity of exactly 100 and no order history will receive the demo default, so back up or record that value before migrating if it matters.

## Try a simulated purchase

1. Add a product to the cart and select Buy Now.
2. Register or sign in. You will return to Home and can continue to checkout from there.
3. Review the order, enter a delivery address and continue to payment.
4. Enter `DEMO-1001` and `2099-12-31`. Request an email code.
5. Copy the six-digit code from the terminal, or check your inbox with SMTP enabled.
6. Confirm payment. The success page displays the order and transaction IDs.
7. Open Account to view history or search for a transaction. Only the owner can retrieve it.

The pending payment link in Account resumes an unfinished checkout across browser sessions. Pending orders expire after 15 minutes. Codes expire after 5 minutes and allow five attempts. Resending and cancellation have cooldowns. A simulated refund restores the card balance and stock once.

The cart allows up to 20 units per product, limited by available stock. Cart items do not reserve inventory. Stock is checked again at payment, and the cart asks you to reduce quantities if availability changes. An expired payment redirects to payment selection when you request another code. Password reset requests show a 60-second wait while keeping the response the same for registered and unregistered addresses.

| Demo card | Valid until | Initial balance |
| --- | --- | --- |
| DEMO-1001 | 2099-12-31 | ₹100,000 |
| DEMO-1002 | 2099-12-31 | ₹25,000 |
| DEMO-1003 | 2020-12-31 | ₹1,000, expired |
| DEMO-1004 | 2099-12-31 | ₹1, insufficient |
| DEMO-1005 | 2099-12-31 | ₹1,000, inactive |

Amounts are stored as integer paise, with 100 paise per rupee. A ₹90 purchase deducts 9,000 paise. The UI formats balances in rupees. Demo cards are shared within the database.

## Email

Console mode prints password reset links, payment codes and receipts to the backend terminal. Account email addresses are not verified. Demo card payments still require the code sent to the registered address. For SMTP, set `MAIL_MODE=smtp`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` and `MAIL_FROM` in the private environment file. Port 587 commonly uses `SMTP_SECURE=false` and STARTTLS. Port 465 commonly uses `true`.

## Razorpay Test Mode

1. Obtain Test Mode API keys from the Razorpay dashboard. Set `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` in `backend/.env`. The key ID must start with `rzp_test_`. Keep the secret on the backend.
2. Run `npm run db:migrate` and restart `npm run dev`. Sign in, add items and enter a delivery address.
3. Choose **Pay by card with Razorpay**. Use a test card from the [Razorpay integration guide](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps). Never enter real card details.
4. The server verifies the checkout signature and checks the captured payment before recording the order. The receipt and transaction appear through the same history workflow as demo payments.

Configure `payment.captured` and refund webhooks on a public HTTPS endpoint ending in `/api/razorpay/webhook`. Set its signing secret as `RAZORPAY_WEBHOOK_SECRET` in the backend environment. Configure automatic capture in the Razorpay dashboard. The background worker also checks pending orders and recent paid, cancelled and review orders. A checkout can be cancelled locally during an outage; late captures are flagged for review. Refunds are synchronized from the test gateway. Saved checkouts can be resumed or checked from another browser. Cart changes require cancelling the saved checkout before starting a new one.

Captured non-card, mismatched, duplicate or late payments are recorded for operator review in `razorpay_payment_events`. They are not fulfilled automatically. Review these records in the dashboard and database. Razorpay test payments are managed in the Razorpay dashboard. The demo refund button only applies to simulated card payments.

Older gateway orders cancelled by migration 007 remain cancelled. Check the Razorpay dashboard for any outstanding test captures from before the upgrade.

Receipts are queued in `mail_outbox`. The worker retries with backoff up to eight attempts, then marks the row with `failed_at` for operator review. SMTP acceptance followed by a crash can cause a duplicate receipt.

## Tests

```powershell
npm run lint
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

Set `TEST_DATABASE_URL` to a dedicated test database. Tests create and drop uniquely named schemas. The browser test uses an isolated local test server and a fake mailer. CI runs lint, API tests, the production build and the browser test.

## Deployment

Build with `npm run build` and run `npm start` with `NODE_ENV=production`. Set a strong pair of secrets, an HTTPS `APP_ORIGIN`, the database URL and SMTP settings. Run migrations before starting the new version. Serve through HTTPS and configure `TRUST_PROXY_HOPS` only for the number of trusted proxy hops in your deployment. The backend serves the built frontend and caches hashed assets. Monitor health, database connectivity, mail failures and application logs. Rate limiting uses process memory, so a multi-instance deployment needs a shared rate-limit store and coordinated operational controls.

The checkout remains simulated in production. Do not enter real card details. Historical payment records are retained during migration for auditing.

## Project structure

- `frontend/src/` contains pages, shared state, styling and API helpers.
- `backend/src/` contains routes, authentication, database access, payment logic and mail delivery.
- `backend/migrations/` contains ordered database changes.
- `backend/test/` contains API tests and the isolated browser-test server.
- `e2e/` contains Playwright tests.
- `legacy/` contains the original UI reference.

## Git workflow

Use `git status` and `git diff` to review changes. Group related small changes into a meaningful commit, then push to the separate RedStore repository.

```powershell
git remote -v
git add <files>
git commit -m "Improve simulated checkout and account security"
git push origin main
```

Confirm that `origin` points to your RedStore repository before pushing. Keep environment files and credentials out of Git.
