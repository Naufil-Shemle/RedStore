# Code review follow-up

The two reviews inspected commit `5a4abbb`. Their findings overlap. This list follows the numbering in the four-page review.

| Finding | Resolution |
| --- | --- |
| 1 | Reset requests validate the token before password hashing and have a route limit. |
| 2 | Failed login limits use the client network and email. Registration and password recovery have separate limits. |
| 3 | The local order is committed before contacting Razorpay. The connection pool has a connection timeout. |
| 4 | Saved checkouts can be cancelled locally during a test gateway outage. Late captures remain eligible for reconciliation. |
| 5 | Verification displays stock and price errors while the order remains pending. |
| 6 | Password changes and resets invalidate outstanding reset links. |
| 7 | Password changes have a per-user limit. |
| 8 | Account email verification and its links have been removed at the user's request. |
| 9 | Refunds lock product rows in the same order as payments. |
| 10 | Account verification no longer gates payments, so other tabs cannot retain a stale verification gate. |
| 11 | Purchase and transaction pages maintain separate state and filters. |
| 12 | The review filter was given its own heading, then removed from customer history at the user's request. |
| 13 | Product cards and details display unavailable stock. The server still checks stock at payment. |
| 14 | Login and registration still go home as requested. Checkout entry points offer a link back to checkout from Home. |
| 15 | Password recovery returns the same response before lookup or mail delivery. Registration still reveals whether an email is available because accounts can be created and signed in immediately without ownership verification. |
| 16 | IPv6 rate limits group addresses by /56. Configure trusted proxy hops correctly when behind a proxy. |
| 17 | An absent environment mode defaults to production, with production configuration validation. |
| 18 | Test gateway refunds are checked by webhook and reconciliation. Full refunds restore stock once. Partial refunds are marked for review. |
| 19 | Resend cooldown duration comes from the server and is displayed using a monotonic browser timer. The server enforces the cooldown. |
| 20 | Expired account tokens and old payment-code send records are pruned periodically. |

The shorter review repeats findings 4, 5, 10, 11, 12, 13, 14, 1, 2 and 6.

## Verification and limits

Run `npm run check` and `npm run test:e2e` with the dedicated test database configured. Tests cover PostgreSQL transactions, simulated gateway outages and refunds, rate limiting, password reset, and desktop and mobile checkout. The gateway and email delivery are mocked in automated tests. Actual Razorpay Test Mode and SMTP delivery require separate manual testing.

Removing account verification means someone can register an address they do not own. Demo payment codes still go to the registered address. Password recovery requires access to that inbox. A future ownership-verification flow would be needed to establish ownership at registration.

## Latest review follow-up

- Expired payment resend requests return to payment selection.
- Product availability refreshes after payment and refund and when the window regains focus.
- Cart quantities are limited by stock and the 20-unit per-product limit. Checkout rechecks availability.
- Password reset displays a 60-second cooldown without disclosing whether an account exists.
- Migration 011 and the seed data provide distinct starting stock levels above 20 for the demo catalog. Existing order history and custom stock are preserved as described in the README.

The customer-facing Needs review section has been removed. Internal test-payment exceptions remain recorded so incomplete payments cannot be mistaken for successful orders.
