# RedStore

A sportswear storefront with a simulated card gateway and optional Razorpay Test Mode checkout. The interface adapts the original RedStore HTML and CSS design in `legacy/` and `frontend/src/original.css`. The application uses React, Vite, Tailwind CSS, Express, PostgreSQL and `pg`.

The local demo gateway accepts fictional `DEMO-…` cards only. Email OTPs authorize a simulated balance deduction. Optional Razorpay Test Mode opens Razorpay's checkout for test cards. Successful purchases create an order, a transaction and a queued receipt.

All amounts use Indian rupees (INR). PostgreSQL stores integer paise, where 100 paise equals ₹1. For example, `price_paise = 5000` displays as ₹50.00. The storefront and email receipts format these values using Indian number grouping.

## Requirements

- Node.js 22 or later and npm
- PostgreSQL 16 or 17 and a user allowed to create tables in the application database
- Git
- An SMTP account only if you want actual email delivery

## Local setup

Open a terminal in the project folder. On Windows, PowerShell commands are shown below.

### 1. Install dependencies

```powershell
node --version
npm --version
git --version
npm ci
npm run setup
```

`npm run setup` installs the locked frontend and backend dependencies. Each directory has its own lockfile. Run it again after pulling dependency changes.

### 2. Create PostgreSQL databases

Install PostgreSQL and open `psql` or pgAdmin as a database administrator. Run the following SQL, replacing the example password with a password you choose.

```sql
CREATE ROLE redstore LOGIN PASSWORD 'choose_a_local_password';
CREATE DATABASE redstore OWNER redstore;
CREATE DATABASE redstore_test OWNER redstore;
```

If `psql` is on your PATH, connect with `psql -U postgres -h localhost`. The test database is separate from the application database. The tests create and remove a uniquely named schema in the test database.

### 3. Configure environment variables

```powershell
Copy-Item backend/.env.example backend/.env
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Run the last command twice. Put the two different values into `JWT_SECRET` and `OTP_SECRET` in `backend/.env`. Set the database password to the one you chose. For passwords containing URL-special characters, percent-encode them in the connection URL.

| Variable | Local value or purpose |
| --- | --- |
| `NODE_ENV` | `development` |
| `PORT` | `3000`, the Express port |
| `APP_ORIGIN` | `http://127.0.0.1:5173`, the exact browser origin |
| `DATABASE_URL` | `postgresql://redstore:YOUR_PASSWORD@localhost:5432/redstore` |
| `TEST_DATABASE_URL` | `postgresql://redstore:YOUR_PASSWORD@localhost:5432/redstore_test` |
| `JWT_SECRET` | First random value, at least 32 characters |
| `OTP_SECRET` | Second random value, at least 32 characters |
| `MAIL_MODE` | `console` for local development or `smtp` for email |

Keep `backend/.env` private. Git ignores it. On macOS or Linux use `cp backend/.env.example backend/.env`.

### 4. Create tables and seed products

```powershell
npm run db:migrate
npm run db:seed
```

Migrations run once per database and are recorded in `schema_migrations`. Seeding updates the catalog and inserts missing demo cards. It preserves existing card balances and status.

### Upgrading an existing database to INR

Stop the development server, back up your database, then run `npm run db:migrate` and restart with `npm run dev`. Migration `003_rename_money_to_paise.sql` renames the monetary columns without changing their values. Existing demo amounts are now interpreted as paise. For example, an old value of `5000` now means ₹50.00. No currency conversion is performed. Review your catalog prices and historical demo transactions before using the database for anything beyond testing. Running the seed command also updates catalog prices from `backend/src/catalog.js`.

### 5. Start the application

```powershell
npm run dev
```

Open **http://127.0.0.1:5173**. Vite proxies `/api` to Express on port 3000. Use the exact address shown because the API checks the request origin. Stop both processes with Ctrl+C.

### 6. Try a purchase

1. Browse products, choose a quantity and add an item to the cart.
2. Select Buy Now. Register with an email address or log in.
3. Review the checkout total and continue to the custom payment gateway.
4. Enter `DEMO-1001` and validity date `2099-12-31`.
5. With `MAIL_MODE=console`, copy the six-digit OTP from the backend terminal. With SMTP, check the registered inbox.
6. Confirm payment. Copy the transaction ID from the success page.
7. Open Account, then Purchase History or Transactions. Search using the transaction ID.

The same demo cards are shared by all users of this database. Balances decrease after successful purchases.

| Card ID | Valid until | Initial balance | Purpose |
| --- | --- | --- | --- |
| `DEMO-1001` | 2099-12-31 | ₹10,000.00 | Successful payment |
| `DEMO-1002` | 2099-12-31 | ₹2,500.00 | Second funded card |
| `DEMO-1003` | 2020-12-31 | ₹1,000.00 | Expired card |
| `DEMO-1004` | 2099-12-31 | ₹1.00 | Insufficient balance for seeded products |
| `DEMO-1005` | 2099-12-31 | ₹1,000.00 | Inactive card |

To reset one demo balance in a disposable local database, connect to `redstore` and run `UPDATE demo_cards SET balance_paise = 1000000 WHERE id = 'DEMO-1001';`.

## Email delivery

Console mode prints OTPs and receipts to the backend terminal for development. To deliver email, set `MAIL_MODE=smtp`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` and `MAIL_FROM` in `backend/.env`. Use credentials and a sender address accepted by your SMTP provider. Port 465 commonly uses `SMTP_SECURE=true`. Port 587 commonly uses `false` with STARTTLS. Restart the backend after changing the file.

An OTP is sent during the request. Receipts are stored in `mail_outbox` and delivered by a worker every 15 seconds. Failed receipt sends are retried with backoff. A crash after SMTP accepts a message can result in a duplicate receipt. Production requires SMTP and HTTPS.

## Razorpay Test Mode

RedStore can open Razorpay Standard Checkout for card payments. The original demo-card flow remains available for local learning. Razorpay test payments do not move real money.

1. Put your test credentials in `backend/.env`. Use a key ID beginning with `rzp_test_` and its matching secret. Keep the secret private.

   ```env
   RAZORPAY_KEY_ID=rzp_test_your_key
   RAZORPAY_KEY_SECRET=your_matching_secret
   ```

2. Run `npm run db:migrate` to add the Razorpay order mapping and payment provider fields. Restart the backend with `npm run dev`.
3. Sign in, add a product to the cart, select **Buy Now**, and continue to payment. Select **Pay by card with Razorpay**.
4. Use a [Razorpay test card](https://razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps#cards), such as `4100 2800 0000 1007`, with any future expiry and a random CVV. Never enter real card details in Test Mode.
5. After payment, RedStore verifies the signature and checks the captured payment with Razorpay before saving the order, transaction and receipt. If capture is delayed, use **Check payment status**. A closed checkout can be resumed in the same browser. Starting a new checkout leaves the old Razorpay order pending, so check its status first.

### Optional webhook recovery

For recovery when the browser closes, configure a public HTTPS URL ending in `/api/razorpay/webhook` in the Razorpay Test Mode dashboard and subscribe to `payment.captured`. Use a public staging URL or an approved tunnel for local development. Set the same webhook signing secret in `RAZORPAY_WEBHOOK_SECRET` in `backend/.env` and restart the backend. The webhook verifies the raw request signature and handles duplicate deliveries.

Without a webhook secret, browser verification and manual status checks still work. A payment may remain pending until checked if the browser closes. This integration accepts test keys only. Live payments require a separate production review and activation.

## Tests and build

```powershell
npm test
npm run build
```

`npm test` needs `TEST_DATABASE_URL`. It tests registration, sessions, origin protection, cart persistence, invalid and expired cards, OTP attempts and expiry, resend cooldown, concurrent verification, balance rechecks, cancellation, user-scoped history and 15 consecutive purchases. Tests use a fake mailer and a temporary schema. The build compiles the React application into `frontend/dist/`.

Run both with `npm run check`. GitHub Actions runs the same checks against a PostgreSQL 17 service on pull requests and selected branch pushes.

## Project structure

```text
frontend/
  public/images/       Original storefront assets
  src/                React pages, state, original CSS and theme styles
  vite.config.js      Development API proxy
backend/
  migrations/         Versioned SQL schema changes
  src/                Express routes, auth, payments, mail and database code
  test/               PostgreSQL integration tests
  .env.example        Environment template
legacy/               Original static HTML pages for reference
docs/BUILD_GUIDE.md    Step-by-step implementation walkthrough
.github/workflows/    GitHub Actions CI
```

Read the [build guide](docs/BUILD_GUIDE.md) to recreate the project manually and understand the request flow, database relationships and security checks.

## Production deployment

Provision a managed PostgreSQL database and an SMTP provider. Set `NODE_ENV=production`, `PORT`, `DATABASE_URL`, unique secrets, `MAIL_MODE=smtp`, SMTP settings and `APP_ORIGIN` to the exact public HTTPS origin, such as `https://shop.example.com`. Never commit secrets. Configure TLS at your hosting platform or reverse proxy. The session cookie is marked Secure in production.

```sh
npm ci --include=dev
npm run setup
npm run build
npm run db:migrate
npm run db:seed
npm start
```

Express serves the built frontend and API from the same origin. Seed only when you intend to create the demo catalog and cards. The service needs a persistent running process for receipt retries. Back up the database and review rate limiting, proxy trust, monitoring and mail deliverability before public use. The in-memory rate limiter is per process and should be replaced with a shared store for multiple instances. This is a simulated gateway and is not suitable for real card processing.

## Git and GitHub

The repository retains the existing `origin/main` history. A local snapshot commit records the UI supplied from the laptop. Feature commits follow it on `feature/redstore-fullstack`. The original folder on `E:` remains unchanged.

The source ZIP contains the tracked files. To restore the complete Git history from the accompanying bundle, run the following from the directory containing the bundle.

```powershell
git clone -b feature/redstore-fullstack redstore-history.bundle redstore
Set-Location redstore
git remote set-url origin https://github.com/Naufil-Shemle/E-commerce-website.git
git fetch origin
```

The workspace repository already has the GitHub remote configured. No branch has been pushed by this project setup.

```powershell
git status
git log --oneline --decorate --graph --all
git remote -v
git fetch origin
git push -u origin feature/redstore-fullstack
```

The push command publishes the branch to your GitHub repository when **you** run it with write access. Open a pull request into `main` on GitHub and review the checks before merging. Do not force-push `main`. For new work, create a branch from the latest `main`, commit each focused change, push the branch and open a pull request.

```powershell
git switch main
git pull --ff-only origin main
git switch -c feature/my-change
git add path/to/changed-file
git commit -m "feat: describe the change"
git push -u origin feature/my-change
```

If `main` does not exist locally, first run `git switch --track origin/main`. The included CI workflow does not configure GitHub branch protection. Enable required checks in the repository settings if desired.

## Troubleshooting

- **Connection refused** — Check that PostgreSQL is running and the host, port and database in `.env` are correct.
- **Password authentication failed** — Check the role password and URL encoding.
- **Invalid request origin** — Open `http://127.0.0.1:5173` or update `APP_ORIGIN` to the exact URL in your browser and restart.
- **No OTP in the inbox** — Check `MAIL_MODE`. Console mode writes to the backend terminal. SMTP errors appear in the API logs.
- **Code expired or attempts exhausted** — Wait for the resend cooldown and request a new code.
- **Insufficient balance** — Use a funded demo card or reset the local demo balance.
- **Port already in use** — Stop the other process or update the Vite proxy, `PORT` and `APP_ORIGIN` consistently.
- **Tests cannot connect** — Create the separate test database and set `TEST_DATABASE_URL`.
