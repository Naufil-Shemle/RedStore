# Build RedStore from scratch

This guide follows the implementation order. Keep the source files open alongside it. Each step names the files to create and explains what belongs in them. Run the tests after the payment step and again after connecting the UI.

## 1. Create the folders

Start with a directory named `redstore`. Initialize Git with `git init -b main`. Copy the original images into `frontend/public/images/` and keep the original HTML in `legacy/` for reference. The archived HTML is not served by Vite.

```text
redstore/
  package.json
  frontend/
    index.html
    vite.config.js
    src/
    public/
  backend/
    package.json
    .env.example
    migrations/
    src/
    test/
```

Create three `package.json` files. The root provides commands that call the frontend and backend packages using `npm --prefix`. The frontend uses React, React Router, Vite and Tailwind. The backend uses Express, `pg`, `bcryptjs`, `jsonwebtoken`, `zod` and Nodemailer. The root uses `concurrently` to run both development servers. Commit all three lockfiles.

The repository already contains the exact dependency versions and scripts. When starting with an empty directory, install the dependencies in the appropriate folder and compare your package files with those in the repository.

## 2. Design the database

Create the migrations in `backend/migrations/` and run them in filename order. Use UUIDs for users, orders, intents and payments. Store INR as integer paise. A ₹50 product has `price_paise = 5000`. The initial migration retains the original column names for compatibility with existing installations. Migration `003_rename_money_to_paise.sql` renames them without changing their values.

| Table | Purpose and relationships |
| --- | --- |
| `users` | Unique email, display name and password hash |
| `products` | Catalog name, image, description and price |
| `cart_items` | One row per user and product, with quantity from 1 to 20 |
| `demo_cards` | Fictional ID, validity date, active status and balance |
| `orders` | Owner, total, status and timestamps |
| `order_items` | Product name, image and unit price captured when the order is created |
| `payment_intents` | One order, one demo card and a hashed OTP challenge |
| `payments` | One successful payment per order and a unique transaction ID |
| `mail_outbox` | One receipt job per paid order |

Foreign keys preserve relationships. The unique constraint on `payments.order_id` prevents two payment records for the same order. The second migration adds the `cancelled` order status. Never edit an already deployed migration. Add a new numbered SQL file for each schema change.

Implement `db.js` with a `pg.Pool` and a transaction helper. Obtain a client, execute `BEGIN`, run the callback, then execute `COMMIT`. On error execute `ROLLBACK`. Always release the client. Use parameterized SQL such as `WHERE id = $1`.

In `db-cli.js`, read migration files in sorted order. Record each applied filename in `schema_migrations`. Use a PostgreSQL advisory transaction lock to prevent two migration processes from applying the same file at once. Add a seed command for the catalog and five fictional cards. Reseeding must preserve card balances.

Create the databases and `.env` using the [README setup](../README.md). Run `npm run db:migrate` and `npm run db:seed`.

## 3. Create the API and authentication

In `config.js`, load `backend/.env` with dotenv. Validate the database URL and two distinct random secrets before starting the server. Production also requires HTTPS and SMTP.

In `app.js`, create an Express application, add JSON parsing with a size limit, cookie parsing and Helmet. Mount routers under `/api`. Return a consistent JSON error with an HTTP status. For state-changing requests, require the `Origin` header to match `APP_ORIGIN`.

In `auth.js` implement these routes.

1. `POST /api/auth/register` validates name, email and password, hashes the password with bcrypt, and inserts the user. Normalize email to lowercase.
2. `POST /api/auth/login` compares the submitted password with the stored hash.
3. Sign a short-lived JWT with the user ID as its subject. Set it in an HttpOnly, SameSite=Lax cookie. Set Secure in production.
4. A middleware verifies the JWT issuer, audience, algorithm and expiry. It puts the verified ID on `req.userId`.
5. `GET /api/auth/me` returns the current profile. `POST /api/auth/logout` clears the cookie.

Apply rate limits to authentication and payment routes. Do not log passwords, session tokens or OTPs outside the explicit development mail mode.

## 4. Build the catalog and cart

In `shop.js`, add `GET /api/products` and `GET /api/products/:id`. Return prices from PostgreSQL. Validate cart items as unique product IDs with integer quantities from 1 to 20.

Add authenticated `GET /api/cart`, `PUT /api/cart` and `POST /api/cart/merge`. The replace operation validates all products and replaces the user's cart inside a transaction. Merge adds guest quantities to the saved cart, capped at 20 per product. Use the authenticated ID in every cart query.

For example, a cart request body looks like this.

```json
{
  "items": [
    { "productId": 1, "quantity": 2 },
    { "productId": 3, "quantity": 1 }
  ]
}
```

The browser never supplies an authoritative price or user ID. Look up prices on the server.

## 5. Create a payment intent

In `payments.js`, implement `POST /api/payments/intent`. Accept the cart items, fictional card ID and validity date. Validate the input and require an authenticated user.

Within a database transaction, lock the user row to serialize new OTP requests. Check the cooldown for pending orders. Fetch the products, calculate the total in paise, and check the card's active status, date and balance. Insert a pending order and its item snapshots.

Generate a six-digit code using Node's `crypto.randomInt`. Generate a random salt. Store an HMAC of the salt and code using `OTP_SECRET`, plus expiry, send time and attempt count. The code itself is sent to the registered email and is never returned by the API.

The intent response contains the intent ID, order ID and server-calculated total. Email is sent after the database commit. If sending fails, expire that challenge and return an error so the user can try again.

## 6. Verify and settle the payment

Implement `POST /api/payments/:id/verify` with an `otp` field. The endpoint must check the intent belongs to the authenticated user.

Use one transaction for settlement.

1. Lock the intent and order with `SELECT ... FOR UPDATE`.
2. If already paid, return the existing transaction ID. This makes a repeated verification safe.
3. Reject cancelled or expired intents and enforce the attempt limit.
4. Compare the HMAC using `timingSafeEqual`. Commit an incorrect-attempt increment before returning an error.
5. Lock the card row and check its status, validity and available balance again.
6. Recalculate the order total from the stored item snapshots and compare it with the order total.
7. Deduct the balance, mark the order paid, insert the payment and insert a receipt job.
8. Update the user's cart by subtracting purchased quantities, then commit.

Generate the transaction ID with `randomUUID`, prefixed with `TX-`. A unique constraint protects it from duplication. The order lock ensures simultaneous verification requests cannot deduct the balance twice.

Add `POST /api/payments/:id/resend` with a 60-second cooldown and a fresh challenge. Reset attempts only when a new code is issued. Add `POST /api/payments/:id/cancel` to cancel a pending order and expire its code. A cancelled order cannot be paid.

## 7. Deliver receipts and expose history

In `mail.js`, create a mailer that either writes development messages to the terminal or uses SMTP. Never enable console mail in production. A worker reads due receipt jobs with `FOR UPDATE SKIP LOCKED`, sends the receipt and marks the job sent. On failure, schedule a retry with backoff. SMTP delivery is at least once, so a crash can produce a duplicate receipt.

In `history.js`, implement `GET /api/orders` and `GET /api/transactions/:transactionId`. Join paid orders, payments and order items. Both queries must include `o.user_id = $1`, using the authenticated user ID. Return 404 for an unknown or another user's transaction.

In `server.js`, validate configuration, check the database, start Express and run the receipt worker periodically. Close the server and connection pool on shutdown.

## 8. Recreate the storefront in React

Set up Vite in `frontend/`. Configure the dev server on port 5173 and proxy `/api` to `http://127.0.0.1:3000`. Configure Tailwind with the `index.html` and `src/**/*.{js,jsx}` content paths.

Import the original CSS in `main.jsx`, then import `theme.css` for the new components and overrides. The original design uses a pink hero, red buttons, product cards, category images, an offer section and a dark footer. The React pages reuse those assets and styles.

Create `layout.jsx` with navigation, a cart count and a theme button. Store the theme in localStorage. `public/theme.js` sets the initial theme before React loads. CSS variables provide light and dark colors. Use media queries for the mobile navigation.

Create `shop-pages.jsx` with the home page, product list, product details, quantity selector, cart and order summary. Fetch the catalog from the API. Use the product ID in the detail URL. Sorting happens on a copy of the product array.

## 9. Connect state and checkout

In `store.jsx`, keep the current user, product list and cart in React context. Store a guest cart in localStorage. On login or registration, merge it into the server cart. For signed-in users, save cart changes through the API. On startup, call `/api/auth/me` to restore the session.

In `account.jsx`, build login and registration forms and the profile page. Use a protected route component for checkout, payment, verification and history. Redirect signed-out visitors to the account page and return them to the requested page after login.

In `checkout.jsx`, show the order summary, then the demo card form. Submit the intent request and retain its ID in sessionStorage for refresh recovery. Show the OTP form, resend timer and cancel action. After verification, refresh the cart and show the order and transaction IDs.

In `history.jsx`, display successful orders and build the transaction search form. Call the user-scoped search endpoint. Never use client-side filtering as the authorization check.

## 10. Test the complete flow

In `backend/test/workflow.test.js`, use Supertest agents to retain each user's cookie. Create a random schema in a dedicated test database, migrate and seed it, then remove that schema after the tests. Inject a fake mailer so tests can read codes without sending email.

Test invalid cards, expired cards, insufficient balance, wrong codes, expiry, resend cooldown and cancellation. Send two simultaneous verification requests and assert that both return the same transaction ID and the balance decreases once. Register a second user and verify that their search cannot retrieve the first user's transaction. Run 15 consecutive purchases and check the final balance and record count.

Run `npm test` with `TEST_DATABASE_URL` configured. Run `npm run build` to compile the frontend. Then perform a manual browser purchase in console mail mode and check both themes and a narrow viewport.

## 11. Track the work with Git

Start each feature on a branch. Review `git diff` and `git status` before staging. Commit a small coherent change, such as the schema, authentication, cart or payment verification.

```sh
git switch -c feature/payment-history
git add backend/src/history.js
git commit -m "feat(history): add user-scoped transaction lookup"
git push -u origin feature/payment-history
```

Open a pull request on GitHub. The CI workflow installs the locked dependencies, starts PostgreSQL, runs the integration tests and builds the frontend. Review the changes and checks before merging. Do not commit `.env`, `node_modules` or generated `dist` files.

## 12. Deploy and operate

Build the frontend and run migrations against the target PostgreSQL database. Configure HTTPS, SMTP and production secrets. Set `APP_ORIGIN` to the public origin and start the Express server. It serves the static frontend and API from the same origin.

Monitor failed receipt jobs and database health. Configure backups and test restoration. For multiple server instances, use a shared rate-limit store and configure proxy trust for the actual hosting network. Keep the gateway restricted to fictional cards. Real payments require a separately designed integration with a payment provider.
