# Viva Derma

Use the Node.js 24 LTS version in `.nvmrc` and its bundled npm. Install dependencies from the project root with `npm ci` using `package-lock.json`. See [Release dependency audit and packaging](DEPENDENCY_RELEASE_AUDIT.md) for the verified release toolchain, artifact exclusions, and production requirements.

## Local development

1. Copy `backend/.env.example` to `backend/.env`. Set `POSTGRES_USER`, `POSTGRES_PASSWORD`, and `POSTGRES_DB`. Set `DATABASE_URL` to match, using the format `postgresql://USER:PASSWORD@127.0.0.1:5432/DATABASE`. URL-encode special characters in the username and password. These values stay on the server.
2. Start PostgreSQL with Docker Desktop running:

   ```sh
   docker compose --env-file backend/.env -f backend/compose.yaml up -d --wait
   ```

   If you already have a local PostgreSQL instance, create a development database and point `DATABASE_URL` to it. Apply the database schema with `npm run db:migrate`.
3. Run `npm run db:migrate` if you have not already applied the schema. In one terminal, start the new API with `npm run backend:dev`. This generates Prisma Client, builds the API, and starts it at `http://127.0.0.1:3002`. Rerun the command after editing the backend.
4. In another terminal, run `npm run dev` and open the URL Vite prints. By default, Vite forwards all `/api` requests to Express on port 3002. For a direct connection, copy `.env.example` to `.env.local` and set `VITE_API_BASE_URL`. Add the exact frontend origin to `CORS_ORIGINS` in `backend/.env` if you use a different frontend port or hostname, and restart the API.
5. The Contact callback form uses Express and PostgreSQL. Callback alerts are off by default. Follow [Callback delivery security](CALLBACK_DELIVERY_SECURITY.md) before enabling either channel. The booking page uses the Express scheduling API.

## Verify the setup

```sh
curl -i http://127.0.0.1:3002/api/health
npm run typecheck
npm run build
npm run backend:typecheck
npm run backend:build
```

A working database returns HTTP 200 with `{"status":"ok","database":"connected"}`. An unavailable database returns HTTP 503. The frontend reports the health check in the browser console in development. Use `npm run backend:start` to run an existing backend build.

The Express entry point is in `backend/src`, with separate routes, controllers, services, middleware, schemas, and configuration. Frontend API modules live in `src/services/api`, with a shared Axios client and TanStack Query provider. Keep real environment files out of Git. Only public configuration belongs in `VITE_*` variables.

## Import existing SQLite data

Stop the legacy port-3001 API and the new notification worker before running the one-time import, so queued notifications cannot be sent by both workers during cutover. Keep the SQLite database as a backup.

```sh
npm run db:migrate
npm run backend:build
npm run db:import-sqlite
```

The importer reads `data/vivaderma.sqlite` without writing to it. For a different source, use `npm run db:import-sqlite -- /path/to/legacy.sqlite`. It preserves IDs, historical appointment rows, and existing notification attempt and acceptance timestamps. Re-running it adds missing rows without overwriting PostgreSQL notification progress. It does not create notification jobs for historical requests that had none.

Start only the Express API after cutover with `npm run api`. Retain the SQLite file securely until verification. Imported unsent alerts are quarantined. The legacy SQLite callback service supports intake only. Never restart an older delivery worker against the migrated database. See [activation and rollback](CALLBACK_DELIVERY_SECURITY.md).

## Test appointment booking

Apply the database migrations with `npm run db:migrate`, then start the API with `npm run api` and Vite with `npm run dev` in separate terminals. Open **Book Now**, choose a treatment and an available time, enter test contact details, and submit. The confirmation means a **PENDING** request was saved. It does not mean the clinic confirmed the visit. Reload or open a second tab to check that the booked time is no longer available.

On the first availability request, booking, or visit to Admin Settings, the server imports the previous `CLINIC_TIME_ZONE`, `CLINIC_WORKDAYS` (0 = Sunday, 6 = Saturday), `CLINIC_OPENS_AT`, and `CLINIC_CLOSES_AT` values from the backend environment into PostgreSQL. Keep those values in place for the first start after migration. The defaults are America/New_York, Tuesday–Saturday, 10:00–17:00, with 30-minute slots, a 60-date booking window including today, and no additional minimum notice. After import, edit working hours and booking rules in Admin Settings. Restarting the server preserves the saved schedule. The initial treatment durations are 60 minutes for both facials, 75 minutes for the in-person acne consultation, and 30 minutes for the virtual consultation.

One clinic calendar is shared by all treatments. PostgreSQL rejects overlapping appointments unless the conflicting appointment is cancelled. Archived SQLite inquiries remain in `customer_requests` and have no time slot. Test submissions should use a disposable database when you need clean availability.

## Manage treatments and the clinic schedule

- Sign in as an administrator and open **Treatments** at `/admin/treatments`. Create or edit categories and choose whether their active treatments appear in **Acne Program**. Use the search and filters to find services. Enter prices in cents, durations in minutes, and a smaller display order to move an item higher in the list. Inactive treatments are hidden from the public catalog and rejected by the booking API. Categories and treatments remain available for editing after use.
- Open **Edit** on a saved treatment to preview, upload, or replace its public image. JPEG, PNG, and WebP files are checked by signature and decoded, with an 8 MB upload limit, up to 6,000 pixels per side and 24 megapixels. Images are resized when needed and re-encoded as WebP without EXIF or GPS metadata. Production should persist and back up `TREATMENT_IMAGE_DIR` (default `data/treatment-images`) separately from `PATIENT_PHOTO_DIR`. Only active treatment images are served through the public catalog API. Both directories stay outside publicly served static paths.
- **All Treatments** and **Acne Program** load the live PostgreSQL catalog. Each treatment's booking link opens the existing booking page with that treatment selected. Booking submits the ID, then the API checks whether the service is still active and whether the time is still available.
- Open **Settings → Schedule** at `/admin/settings/schedule`. Enable working days, add non-overlapping intervals separated by breaks, and add full-day or timed blocks. The same timed block applies to each date in its date range. Set slot length (the spacing between offered appointment starts), minimum notice, and maximum booking window. Use **Check for appointment conflicts** before saving. Saving also recalculates conflicts and keeps existing appointments. The booking page refreshes availability when focused and every 30 seconds while open.
- Appointment durations use elapsed time and slot labels include the clinic time-zone abbreviation. On the spring daylight saving transition, nonexistent clock times are skipped. On the fall transition, an hour can be offered twice under different offsets.
- Each new appointment stores the name, price, and duration that applied when it was booked. For older PostgreSQL appointments, the migration reconstructs duration from the appointment interval and copies the available name and price from the catalog at migration time. Earlier name and price changes cannot be recovered from those rows. Archived SQLite inquiries stay separate.
- Management endpoints require an authenticated administrator and trusted origin for changes. Admin changes are audited. PostgreSQL still enforces the clinic-wide exclusion constraint against overlapping non-cancelled appointments. Booking reads the treatment and schedule under locks so a concurrent catalog or schedule edit is applied in a definite order.

For a local smoke test, use a fictional treatment with a synthetic image. Make it active, open its public card and confirm booking preselection, then make it inactive and check the direct booking URL. Next, block a fictional appointment’s date, preview the conflict, and confirm the booking still appears after saving even though the date offers no new times. Run `npm run backend:test:management` after building the API and applying migrations to a disposable PostgreSQL database configured through `AUTH_TEST_DATABASE_URL`. The test uses its own temporary image directory.

## Manage the shop catalog

1. Run `npm run db:migrate` and restart the API. The migration creates `products`, `product_categories`, and `product_images`. The shop starts empty.
2. Sign in as an administrator and open **Shop** at `/admin/shop`. Create a category, then add a product with a unique SKU and URL slug. SKUs are normalized to uppercase and slugs use lowercase words separated by hyphens. Prices are integer USD cents and the optional comparison price must be higher. Stock and its low-stock threshold are non-negative whole numbers. Low stock counts products with positive stock at or below the configured threshold. The dashboard totals cover the full catalog, including drafts and archived stock.
3. Save the product as a draft, then choose its images. The editor can upload several at a time, set the primary image, reorder the gallery, and replace an image. The first image appears on the product card. Save the product as **ACTIVE** to publish it or **ARCHIVED** to remove it from the public catalog. There is no permanent product deletion endpoint.
4. Open **Shop** at `/shop`. Try search, category filters, sorting, and pagination. Featured products appear on the unfiltered first page in display order. Open a card at `/shop/:slug` to view its gallery, product information, availability, and related products. The public endpoints return only active products and a Boolean stock indicator. Draft and archived images require admin access.
5. For automated checks, build the backend and apply migrations to a disposable PostgreSQL database, then run `AUTH_TEST_DATABASE_URL=... npm run backend:test:shop`. Use fictional products and generated images for browser checks. Verify that archiving also makes the direct detail and image URLs unavailable. Existing clinical and booking suites use the same disposable database setup.

Product management routes require an authenticated administrator and use trusted-origin checks on writes. Zod validates data and filters. PostgreSQL enforces unique SKUs and slugs and non-negative price and stock values. The audit log records the administrator, timestamp, changed fields, and publication status for product and category changes, including price, stock, and gallery edits.

Product images use the same JPEG, PNG, and WebP validation as treatment images. Uploads are limited to 8 MB per file, 6,000 pixels per side, 24 megapixels, and 12 files per product. The server re-encodes each image as WebP without source metadata and uses generated UUID storage keys. `PRODUCT_IMAGE_DIR` defaults to `data/product-images`. Keep it on a persistent volume separate from treatment images and private patient photos. The API serves images by database ID. Failed writes attempt to remove unreferenced files and replacements retire the old file after commit. After an interrupted process, an operator can reconcile orphan WebP files against `product_images.image_key` with the API stopped and the image directory backed up. Retain all referenced files, including those belonging to drafts and archived products.

For later care-plan integration, products have stable IDs independent of SKU and slug. Existing care plans retain their original manually entered text and can be linked explicitly in a future phase.

Admin, patient-dashboard, shop, and booking pages load their route modules on demand. The production build's entry chunk went from **506.28 kB** to **302.42 kB** minified. Including the shared Axios client preload, initial HTML references **393.06 kB** of JavaScript (about **127.23 kB** gzip), down from **506.28 kB** (156.26 kB gzip).

## Use the cart and manage inventory

1. Run `npm run db:migrate` and restart the API. The migration adds carts, cart items, and inventory movements. Existing positive stock quantities become opening balances without changing available stock.
2. Publish a fictional product with stock using **Admin → Shop**. As a guest, use **Add to Cart** on the listing or detail page. The bag icon opens `/cart` and shows the number of selected units. Update a quantity, remove an item, or confirm **Clear cart**. Reload the page to verify persistence.
3. Sign in or register to merge the guest cart into the account cart. The server combines duplicate lines and drops or reduces selections that exceed current availability or cart limits. The cart reports any reduction. Sign out and sign in again to verify that each account restores its own cart.
4. In **Admin → Shop → Edit**, use **Inventory** to increase or decrease stock and enter a reason. The movement history shows the time, previous and new quantities, delta, and reason. Product creation and version-checked stock edits share the same transaction service as inventory adjustments. The admin audit log links inventory events to their movement and administrator.
5. For integration tests, build the backend and apply migrations to a disposable PostgreSQL database. Set `AUTH_TEST_DATABASE_URL` to that database and run `npm run backend:test:cart`. The suite uses fictional products and accounts and verifies authorization, concurrent cart and inventory updates, account isolation, merges, and subtotal calculations.

The cart API derives identity from the authenticated session or a random 256-bit guest cookie. Only the guest token digest is stored in PostgreSQL. The cookie is HttpOnly and SameSite=Lax, with Secure and a host-only prefix under the secure cookie configuration. Cart writes check the trusted origin and are rate-limited. Cart responses use `Cache-Control: no-store`. The browser also supplies an account precondition so a stale tab cannot read or update the newly signed-in account’s cart under the previous identity. The server always authorizes from cookies. PostgreSQL enforces one item per product per cart. Row locks serialize updates to the same cart or product. Cart data is independent of patient profiles.

The guest cart lifetime is 30 days. Expired carts and consumed merge tokens are ignored immediately. Physical cleanup of expired guest rows is an operational retention task. A cart supports up to 100 product lines and 99 units per line, subject to current stock. The server recalculates subtotals from live USD prices and counts only units currently available. Price changes and unavailable items are shown in the cart. Selecting a product does not deduct or reserve its stock. The checkout page reviews delivery and totals. Live submissions are disabled by default and require explicitly configured Stripe and Stripe Tax.

## Checkout, delivery settings, and orders

- Apply migrations with `npm run db:migrate` and rebuild the API. **Settings → Shipping and pickup** at `/admin/settings/shipping` controls enabled methods, the flat rate and free-shipping threshold in USD cents, supported US states and DC, and the pickup address and instructions. New installations start with both methods disabled. The catalog does not supply an address, shipping fee, or tax rate.
- From the cart, **Proceed to Checkout** opens `/checkout`. Guests and signed-in customers can review contact information, delivery method, current product prices, shipping and tax. Pickup costs no shipping charge. The server blocks the submission if the delivery method, address, tax settings, price confirmation, or required stock fails validation.
- **Admin → Orders** at `/admin/orders` shows paginated order details and status history. Date filters use inclusive UTC calendar dates. Managers can cancel eligible unpaid orders with a reason. Paid shipping orders move through Confirmed, Processing, Shipped (with carrier and tracking), and Completed. Paid pickup orders move through Confirmed, Processing, Ready for Pickup, and Completed. Cancellations, expiration, and payment states have separate effects on fulfillment and inventory.
- **My Orders** at `/account/orders` shows only the signed-in patient's own account orders. The general order API also uses the authenticated user ID directly, independent of patient profiles. Guest test orders return an opaque access code only at creation or same-owner idempotent replay. Use the UUID and `X-Order-Access` header with `GET /api/checkout/guest-orders/:id`. Keep that code private. The API stores its digest and does not match guest orders to accounts by email. Guest access is currently an API with access details shown on the confirmation screen.
- Names, SKUs, prices, quantities, totals, contact details, and destination are snapshotted at checkout. Orders do not change when the catalog changes. The server binds each reviewed total to the current cart and delivery data, revalidates it inside the reservation transaction, and uses one active order per cart and a per-cart idempotency key to prevent duplicate reservations. The cart keeps its items until trusted payment confirmation; lines changed after submission are preserved.
- Stock is physical stock minus live reservations. Reservations expire after `SHOP_RESERVATION_MINUTES` (30 by default). Expired reservations stop counting immediately. The worker marks expired orders at startup and each minute using PostgreSQL locks, so multiple workers can safely overlap. To drain pending expirations after downtime or from an external scheduler, run `npm run db:expire-orders` against the migrated database after building the API. Expiration and cancellation release stock without reducing physical units. Trusted payment confirmation consumes the reservations and creates the physical inventory movements atomically. Admin stock edits cannot reduce stock below live reservations. The catalog discloses only availability, and the admin product's inventory panel displays physical, reserved, and available units. The existing low-stock and out-of-stock admin filters use physical units.
- Customer and admin order responses use `Cache-Control: no-store`. Mutations check the trusted origin, order management requires ADMIN, and the checkout order API rate-limits requests. Status history records the actor, timestamp, reason, and status. Contact details and guest access codes stay out of application logs.

### Test a development order

1. Use a disposable database and fictional data. Start the API with `NODE_ENV=development DEV_CHECKOUT_ENABLED=true DEV_TAX_BPS=750 npm run backend:dev` for a fictional 7.5% test rate. Configure delivery in Admin Settings using fictional addresses and prices. The example rate applies only to development/test subtotal and shipping. A missing test rate blocks submission. The live environment disables the simulation endpoint. Stripe payment processing requires its own explicit enablement.
2. Add a published fictional product and review the order. Confirm the total to create an **unpaid test order**. Review the reservation and history in Admin Orders. To verify payment finalization on a development or integration-test server, use the authenticated ADMIN `POST /api/admin/orders/:id/test-payment` endpoint with a trusted Origin. There is no public payment simulation action.
3. To test automatically, build, migrate a disposable PostgreSQL database, and run `npm run backend:test:orders` with `AUTH_TEST_DATABASE_URL` pointing to it. This exercises stock locks, ownership, snapshot preservation, lifecycle restrictions, expiration, and production gating.

Live checkout requires trusted Stripe payment confirmation and configured Stripe Tax. Card details stay on Stripe Hosted Checkout. Orders keep an independent cart identifier and snapshots. The guest-cart cleanup command described below preserves carts with pending checkout and keeps all order records.

## Stripe test-mode setup

Use a separate local PostgreSQL database and fictional test data. Apply migrations with `npm run db:migrate`. The backend uses the official Stripe Node SDK and Stripe-hosted Checkout. No publishable key or client-side Stripe library is needed for the redirect. Enable cards in Stripe's Payment methods settings. Enable Apple Pay and Google Pay where available. Stripe determines wallet visibility from the supported device, browser, and wallet setup. Add Viva Derma's branding in Stripe Dashboard. The app requests only immediate card-based payment methods. [Stripe Checkout](https://docs.stripe.com/payments/checkout) · [Stripe wallets](https://docs.stripe.com/payments/wallets)

In `backend/.env`, use the following variables. Never put secrets in Vite variables, commits, screenshots, or chat.

| Variable | Purpose |
| --- | --- |
| `STRIPE_PAYMENTS_ENABLED` | Set to `true` to enable Hosted Checkout. Defaults to `false`. |
| `STRIPE_LIVE_PAYMENTS_ENABLED` | Keep `false` in development. A live secret key requires this additional opt-in. |
| `STRIPE_SECRET_KEY` | Stripe sandbox secret key for testing. |
| `STRIPE_WEBHOOK_SECRET` | Signing secret from the Stripe CLI session locally, or the registered webhook destination in production. |
| `STRIPE_FRONTEND_URL` | Exact frontend origin, also included in `CORS_ORIGINS`. For example, `http://localhost:5174` if that is where Vite is running. Live mode requires HTTPS. |
| `STRIPE_TAX_ENABLED` | Explicit opt-in after configuring Stripe Tax. |
| `STRIPE_PRODUCT_TAX_CODE` | Owner-verified default tax code for the catalog. Products can override it in Admin Shop. |
| `SHOP_RESERVATION_MINUTES` | Existing reservation setting. Stripe reservations start with at least 35 minutes to allow for Checkout's 30-minute minimum session lifetime and creation buffer. |
| `DEV_CHECKOUT_ENABLED` | Leave `false` for Hosted Checkout testing. The earlier unpaid simulator is development/test only, and cannot confirm a Stripe order. |

### Tax setup and delivery

- In Stripe Tax, configure the actual US business origin and active registrations for the jurisdictions where the business collects tax. Confirm the catalog tax classifications and use exclusive tax behavior for prices displayed in Viva Derma. Do not copy a test registration or fictional address into live settings. [Stripe Tax setup](https://docs.stripe.com/tax/set-up) · [Stripe product tax codes](https://docs.stripe.com/tax/tax-codes)
- In **Admin → Settings → Shipping and pickup**, configure supported regions, delivery prices and the actual pickup location. The app sends the reviewed destination for shipment, the pickup location for pickup, and the applicable delivery charge to Stripe Tax. The calculated amount is reviewed before redirect, charged as an explicit sales-tax component in Hosted Checkout, and recorded as a Stripe Tax transaction after verified payment. Unsupported or unconfirmed live tax treatment blocks payment. [Tax calculations](https://docs.stripe.com/api/tax/calculations/create) · [Tax transaction recording](https://docs.stripe.com/api/tax/transactions/create_from_calculation)
- Hosted Checkout uses the **delivery address already accepted in Viva Derma**. Stripe's billing details do not change where the order will ship. Amounts and shipping snapshots are immutable after submission. Checkout rejects totals below the minimum charge; review rejects a changed amount and asks the customer to confirm it again. [Stripe currency limits](https://docs.stripe.com/currencies#minimum-and-maximum-charge-amounts)

### Webhook and payment testing

With the Stripe CLI signed into the intended sandbox, forward the events below. Copy the printed signing secret into the backend environment before restarting the API:

```sh
stripe listen --events checkout.session.completed,checkout.session.expired,checkout.session.async_payment_succeeded,checkout.session.async_payment_failed,payment_intent.succeeded,payment_intent.payment_failed,refund.created,refund.updated,refund.failed --forward-to http://127.0.0.1:3002/api/stripe/webhook
```

Then run `npm run backend:dev` and `npm run dev`. Create and publish a fictional product, configure fictional local delivery settings, add the item to the cart, and confirm the reviewed total. Complete Hosted Checkout with Stripe's official test cards, for example `4242 4242 4242 4242` for success or `4000 0000 0000 0002` for a generic decline. Use the Stripe testing instructions for test expiry and security-code details. Check Admin Orders and My Orders after the verified event. Return redirects can show **Payment Processing** while the webhook is outstanding. Closing the Stripe tab does not release the reservation. The payment status page can resume or explicitly close an unpaid session. Guest access works via the cart cookie or the private order access code. [Stripe CLI forwarding](https://docs.stripe.com/stripe-cli/use-cli#forward-events-to-your-webhook) · [Stripe test cards](https://docs.stripe.com/testing)

For automated checks, build the API and migrate a disposable PostgreSQL database, then run `npm run backend:test:stripe` with `AUTH_TEST_DATABASE_URL`. It uses Stripe SDK signature verification with a local test signing secret and stubs provider API calls. The suite does not require Stripe credentials and does not send payments or tax transactions to Stripe.

### Refunds and reconciliation

In **Admin → Orders → Stripe payment**, use **Request refund**, enter cents and the reason, and confirm. Outstanding requests reduce the refundable balance. Verified Stripe responses update refund history and the financial status. Partial refunds retain the original fulfillment status. A full refund marks payment Refunded. Refunds leave stock unchanged; record physically returned, resellable stock in **Admin → Shop → Inventory**. Successful refunds are recorded as Stripe Tax reversals. Avoid logging customer addresses, hosted session URLs, or guest access codes. [Stripe refunds](https://docs.stripe.com/refunds) · [Stripe Tax reversals](https://docs.stripe.com/api/tax/transactions/create_reversal)

- The API tries reconciliation at startup and periodically. Run `npm run db:reconcile-payments` from a scheduler against the same migrated database, with Stripe credentials for that environment. Maintain a recurring webhook and reconciliation monitor. Keep the original Stripe credentials and webhook live while draining existing orders after disabling new checkout. Review repeated command failures and orders showing **Stripe reconciliation requires review** in the admin console.
- A Checkout Session that is still payable, processing, or whose creation outcome is unclear keeps its stock reserved. Stripe-confirmed expiration or cancellation releases it. After a lost create response, retry the existing order with its original key or reopen it from Checkout. Older ambiguous attempts are reconciled against the provider before release. A stale unresolved refund is flagged for manual review rather than retried with a potentially pruned idempotency key. Review the Stripe payment, refund, or tax transaction reference before manual intervention.
- `npm run db:expire-orders` handles local development-only orders. For Stripe-backed orders use reconciliation. Run `npm run db:cleanup-guest-carts` separately after applying the clinic's retention policy. It removes guest carts more than seven days past their expiry and skips any cart with an active order. Order snapshots and history do not depend on that cart row.

### Live activation checklist

1. Complete Stripe account activation and verify the actual origin address, registrations, tax codes, shipping regions, rates, and pickup details. Confirm the accounting treatment of tax and refunds with the business owner before opening live payment.
2. Configure the branded Stripe Checkout sandbox and verify success, decline, cancellation, and both refund paths. Confirm that the sandbox webhook handles delivery retries and that inventory movements match Stripe events.
3. Configure a production HTTPS webhook destination on `/api/stripe/webhook`, subscribe to the events above, and use the live destination signing secret. Use the Checkout API version supported by the installed SDK. Monitor consecutive delivery failures and reconcile immediately after an outage. [Stripe webhook setup](https://docs.stripe.com/webhooks)
4. Set the production HTTPS frontend origin, use secure cookies, confirm job monitoring, and enable `STRIPE_PAYMENTS_ENABLED` and `STRIPE_LIVE_PAYMENTS_ENABLED` only with the live Stripe secret and production tax settings. The default configuration leaves both switches off.

## Secure patient messages and in-app notifications

- Apply `npm run db:migrate` and restart the API. **Patient Messages** lives at `/admin/patient-messages`; the existing **Contact Messages** page is still at `/admin/messages`. An administrator can also start from **Message Patient** on a patient profile. The patient's inbox is at `/account/messages`. Bell notifications are available on both authenticated dashboard layouts.
- Self-registration creates a linked profile but does not verify it for private messaging. No previous accounts are automatically approved. The patient opens **Messages** while signed in and generates a one-time code. An administrator verifies their identity in person, observes the code in the signed-in portal, and enters it for that exact patient profile. Codes expire after ten minutes, can be regenerated, are checked with rate limits, and stored as keyed digests. Approval is tied to the exact profile/account relationship. A conversation pins the verified user ID, so changing a profile's account link cannot transfer conversation history to a different account. Unlinked clinic profiles use the secure invitation and in-person linking workflow below. Existing accounts must verify their email before using private messaging. The code verifies the signed-in account in conjunction with the clinic's in-person check; it is not an email verification flow.
- There is one clinic conversation per verified patient profile. Authorized clinic administrators share the clinic inbox; unread state is tracked separately per administrator. The patient can see when a clinic administrator has read their reply. Messages are plain text with a 4,000-character limit. The composer retries transient failures with the same request ID, and older pages use a message cursor scoped to that conversation. The UI polls through TanStack Query only while active, keeps draft text in memory, and warns that messages are not monitored continuously or suitable for emergencies.
- Explicitly publishing a visit, skincare plan, or private photo, changing a linked appointment status, or receiving a message queues an in-app notification. The queue write is atomic with the originating action. A worker creates the visible alert after commit. It also runs at startup, and the recipient's next notification request can deliver queued items without waiting for the worker. Each recipient/event pair is unique. Previews contain generic text and lead to resources that enforce their own authorization. Guest appointments and unlinked clinic profiles have no recipient account.
- Authorization uses the session and verifies patient membership on every conversation call. Request bodies cannot specify senders or roles. A browser session precondition prevents stale tabs from reading or writing under a different account. Trusted origins and rate limits protect writes; private responses use `Cache-Control: no-store`. Private query caches are removed on logout or account changes, and React renders message text without HTML interpretation. Audit entries record administrative verification, conversation creation, and message IDs without message bodies. Outbound messaging services and clinical text remain separate.

### Local testing and operational requirements

1. Use a disposable database and register a fictional patient. Before verification, confirm they cannot open a conversation. Copy a newly generated code from the fictional patient's portal using a separate browser profile or private window for the administrator. In **Patient Messages → Find a patient**, select that account, verify it using the code, then start the conversation.
2. Exchange synthetic messages, mark messages read, open the notification bell, and confirm a different fictional account cannot access the conversation. To trigger clinical notifications, publish a fictional visit or plan, publish a synthetic private photo, or update an appointment linked to the account.
3. Build the backend, migrate a disposable PostgreSQL database, and run `npm run backend:test:messaging` with `AUTH_TEST_DATABASE_URL`. The suite uses temporary photo storage and does not contact messaging providers.

Before production, document the clinic-approved identity verification procedure, staff account access and prompt revocation, handling of account relinking, incident response, and record access requests. Define retention and authorized deletion for messages, receipts, notifications, audit metadata, and backups. Apply encrypted storage and transport, access-restricted backups with tested restores, and monitoring for queue delays without storing private content in logs. Clinical and service staff should review the messaging notice and operating workflow. This implementation alone does not establish HIPAA compliance. SMS, email, AI-assisted drafting, and message attachments are future work.

### Administrator voice dictation

In **Admin → Patient Messages**, open a verified conversation. Choose **Start voice recording** and grant microphone access. Stop to preview the audio, or cancel to discard it. Choose English, Russian, or automatic detection and select **Transcribe recording**. Review the editable text and append it to the current draft or replace the draft. Select **Send Message** to save and send the final text through the existing messaging workflow. The patient sees only the submitted message. Record again or retry transcription from the preview as needed.

- On localhost, install current, security-patched FFmpeg and FFprobe and put both on the backend process PATH, or configure their executable paths in `backend/.env`. Outside localhost, the browser requires a secure HTTPS context and microphone permission. Browser recording support varies.
- The default provider is disabled. For fictional local demos and tests, set `NODE_ENV=development VOICE_PROVIDER=mock` before starting the backend. The mock returns fixed text and is rejected in production. `VOICE_MAX_SECONDS` defaults to 120.
- For the API test, build the backend, deploy migrations into a disposable PostgreSQL database, and run `AUTH_TEST_DATABASE_URL=… npm run backend:test:voice`. Install FFmpeg and FFprobe in the test environment as well. Use fictional profiles and synthetic recordings.
- The upload is capped at 8 MiB and validated against its declared format, decoded audio stream, and actual duration. Supported containers are WebM, Ogg, MP4, and WAV. The server transcodes to a metadata-free WAV using pipes. Application audio processing uses memory, with no audio files on disk. The browser releases the microphone and discards its transient audio and transcript when leaving the conversation. Transcription responses use `Cache-Control: no-store`.
- The optional OpenAI provider requires `VOICE_PROVIDER=openai`, `VOICE_EXTERNAL_APPROVED=true`, and the API key and project ID on the server. Before setting the approval flag, document the clinic's privacy review, confirm endpoint and project eligibility, complete applicable agreements, and verify retention controls. Never submit patient recordings before that review. Only normalized audio and the language setting are sent. The recording itself may contain patient information. Provider policies and retention depend on the approved project. This setup does not establish HIPAA compliance. [OpenAI API data controls](https://developers.openai.com/api/docs/guides/your-data)

### Prisma dependency audit

The previously reported high-severity advisory affected `prisma → @prisma/config → effect`. npm and pnpm now override Effect to `3.22.1` under `@prisma/config` only. Prisma stays on `7.10.1`. Both `npm audit` and `npm audit --omit=dev` reported zero vulnerabilities after the change. [GitHub advisory GHSA-7589-6fvf-x4pw](https://github.com/advisories/GHSA-7589-6fvf-x4pw)

With `NODE_OPTIONS=--trace-deprecation`, the messaging and related regression suites traced the existing pg warning to the Prisma PostgreSQL adapter's `PgTransaction.performIO` via the generated client runtime. It is emitted when another query is already in flight on that same client. Existing transactions still pass with pg 8. The warning remains visible because pg 9 plans to remove this behavior.

### Transactional SMS notification setup

Patient SMS is off by default. Existing in-app alerts and the staff callback notification pipeline use their existing settings. Registration and bookings never enroll a person in SMS. Guest appointments and guest orders remain ineligible until there is a separate verified account-linking flow.

1. Run `npm run db:migrate` and build the backend. For local tests set `NODE_ENV=development SMS_ENABLED=true SMS_PROVIDER=mock`. The development provider accepts fictional North American numbers such as `+12125550100`. Use fixture code `000000`. This provider sends no SMS and is rejected in production.
2. In **Patient Dashboard → SMS Preferences**, save an international phone number, request a code, verify the phone, choose categories and language, and explicitly consent. Verification uses phone ownership with per-account and per-number limits. A changed number or provider requires fresh verification. Users can withdraw in the portal or through their carrier. A provider START clears carrier suppression but fresh portal consent remains required. Twilio handles the STOP, START, HELP and localized keyword responses configured in Advanced Opt-Out. [Twilio Advanced Opt-Out](https://help.twilio.com/articles/31560110671259-How-to-Track-Opt-Out-Opt-In-and-Help-Messages-Using-the-OptOutType-Parameter)
3. In **Admin → SMS Notifications**, enable individual transactional events and choose the standard or generic short variant for each. Templates are fixed English and Russian text with the official site's account link. No free-text sending or template substitutions are available. The admin can queue one approved generic notice per eligible profile each UTC day. Search uses up to four trailing phone digits and the table shows only the masked number.
4. The initial reminder lead is 24 hours. Enable reminders and their event in the same panel. On confirmation or reschedule, the system schedules a reminder from the appointment's exact timestamp. Quiet hours use clinic local time and follow daylight saving time. Messages wait until the next open send window. A reminder whose next send window falls after the appointment is cancelled. Changing lead time updates pending reminders. Previously confirmed appointments without queued reminders are not backfilled automatically.

#### Twilio and deployment

After the clinic approves external SMS, configure the dedicated Messaging Service and Verify Service. Set `SMS_PROVIDER=twilio`, `SMS_ENABLED=true`, and `SMS_EXTERNAL_APPROVED=true` together with `SMS_TWILIO_ACCOUNT_SID`, `SMS_TWILIO_AUTH_TOKEN`, `SMS_TWILIO_MESSAGING_SERVICE_SID`, and `SMS_TWILIO_VERIFY_SERVICE_SID` on the backend. Use HTTPS origins for `SMS_WEBSITE_URL` and `SMS_WEBHOOK_BASE_URL`. Never expose the account token to the frontend. Twilio Verify sends and checks codes. Configure its verification consent language and service limits. Before enabling, confirm that Verify and Programmable Messaging are approved for the clinic's specific use.

Configure the Messaging Service to POST Advanced Opt-Out webhooks to `https://<webhook-host>/api/sms/twilio/inbound`. The server supplies a per-attempt `/api/sms/twilio/status/<attempt-id>` callback URL on each provider submission. Forward the original URL and form parameters unchanged through the public proxy. The SDK verifies the signature against the configured HTTPS origin. Configure Twilio webhook retry behavior for transient errors and monitor callback failures. To pause sending while retaining signed opt-outs and delivery callbacks, keep the approved Twilio configuration and set `SMS_ENABLED=false`. Accepted API requests are submitted. Delivery is recorded from a verified callback. [Twilio webhook security](https://www.twilio.com/docs/usage/webhooks/webhooks-security)

Run at least one Express process with `SMS_WORKER_ENABLED=true` to poll the PostgreSQL outbox every 10 seconds. Multiple workers claim distinct rows. Delivery eligibility is checked again immediately before submitting, including consent, category, verified phone, patient or order ownership, quiet hours and current appointment status. Automatic retries use bounded backoff for definitive provider rate limits. The admin can retry an eligible rate-limited job within the total attempt limit. Ambiguous failures and stale claims stay parked for reconciliation from a verified callback. Operators should investigate them in the provider console before any replay. Monitor queue age, stale claims, opt-out webhook health and provider errors. Review retention and scheduled purging for delivery attempts, consent evidence, inbound tracking and verification throttle rows before production.

Confirm applicable HIPAA and TCPA obligations, consent language and retention, sender/carrier registration, opt-out handling, and any required agreements, including a BAA if applicable. Phone numbers and even generic clinic context can be protected information. Assess the approved Twilio products and account settings, redaction, provider retention, logs, backups and access before enabling live service. Generic wording and a provider integration do not establish compliance. [Twilio HIPAA accounts](https://www.twilio.com/docs/iam/twilio-editions/hippa)

For the automated regression, use a disposable PostgreSQL database and run `AUTH_TEST_DATABASE_URL=… npm run backend:test:sms` after migrations and the backend build. Tests use fictional recipients and mocked delivery. Actual carrier delivery requires a separate approved test.

### Administrator AI writing assistant

The assistant supports Fix Grammar, Improve Clarity, Make Professional, Make Friendly, Make Shorter, Translate to English and Translate to Russian. In **Admin → Patient Messages**, write a draft or append a reviewed transcript from Voice Dictation. Highlight an excerpt to edit only that selection, or leave the cursor in the draft to edit the whole field. Open **AI Assistant**, choose an action and request a suggestion. Compare it with the original, edit or discard it, and select **Apply Suggestion** to update the draft. Use **Send message** separately. A response for a draft that has changed cannot overwrite the current draft.

Patient-facing visit drafts and skincare instructions have the same writing control. The private clinical note, product name, amount, frequency, step order and tracker schedule stay outside the request. Contact replies are local drafts for review. Product and treatment descriptions change only when an administrator applies a suggestion and explicitly saves the form.

- Default provider is disabled. For fictional demonstrations, start the backend with `NODE_ENV=development WRITING_PROVIDER=mock WRITING_CLINICAL_ENABLED=true WRITING_NONCLINICAL_ENABLED=true`. The mock uses fixed transformations and bilingual fixtures. It is unavailable in production. For the isolated integration test, migrate a disposable database and run `AUTH_TEST_DATABASE_URL=… npm run backend:test:writing` after building the backend.
- Live use requires the backend-only `WRITING_OPENAI_API_KEY`, `WRITING_OPENAI_PROJECT_ID`, and `WRITING_MODEL` for a model supporting Responses Structured Outputs. Enable the intended scope and set `WRITING_PROVIDER=openai` and `WRITING_EXTERNAL_APPROVED=true` after approval. Clinical editors and contact replies additionally require `WRITING_PATIENT_DATA_APPROVED=true`. Keep each scope disabled until approved for that workflow. [OpenAI Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs)
- The application sends the administrator-selected draft field, action and language to the provider. It passes no context records, identifiers, history, audio, private notes or tools. The input can still contain sensitive information. Have the clinic review endpoint and project eligibility, agreements, provider retention, and handling of patient data before external processing. `store: false` disables response storage for the request, subject to the provider's other applicable data controls. [OpenAI data controls](https://developers.openai.com/api/docs/guides/your-data)
- Numbers and recognizable terms are protected in external requests with placeholders. Changes to numbers block application until corrected. Changes to recognizable clinical units and negations are flagged. Clinical editors require explicit review, including drug and product names, warnings and the meaning of the instructions. These comparisons cannot establish clinical accuracy or detect every semantic change. Verify translations, keep source facts, and write any new clinical recommendations separately through the clinic's clinical review process.
- **Admin → AI Assistant** shows provider availability, approved editing scopes, daily request counts, token counts when reported, and sanitized errors. The daily UTC budget defaults to 40 requests shared by administrators and cannot exceed the server cap. Each request consumes one slot once reserved, including failed or cancelled requests. The SDK may retry a transient error at most once within the request timeout. Cost estimates are unavailable because reliable prices are not configured. Only aggregate usage and settings audit metadata are stored. AI drafts and suggestions are kept in memory and cleared when leaving an editor, switching patient or signing out.

### Account security and transactional email

- **Email verification:** after registration, the account email queue sends a single-use link when configured. Open the link while signed in to the intended account. **Account Security** shows verification status and can resend the email. The default link lifetime is 24 hours and a resend after the one-minute cooldown replaces the prior link. Existing users keep their sessions and profile associations. They must verify their email to use private messaging and protected clinical routes. Clinical routes also require the existing in-person identity approval.
- **Password recovery:** request a link at `/forgot-password`. The response is the same for existing and unknown email addresses. Use `/reset-password` to set a new password. The reset token expires in 30 minutes by default and concurrent requests can consume it only once. A successful reset revokes every session and outstanding reset link. After a password change or reset, sign in again with the new password.
- **Invitations:** in **Admin → Patients → Account Linking**, the administrator can invite the address already attached to the patient profile, view status, replace an invitation, or revoke it before linking. The recipient signs in or registers, verifies that same email, and accepts the invitation. Acceptance prepares linking only. In **Account Security**, the patient generates an eight-digit code and presents it in person. The administrator verifies identity and approves the specific invitation using that code. A clinic profile can replace an empty registration stub, which is preserved as a retired record. Linking stops for an account with an existing populated profile or conflicting associations. Those records require separate clinic review. Guest records are never linked by email matching.
- **Sessions:** all users can view their current and other active sessions, revoke individual sessions, sign out everywhere and change their password after confirming the current password. The sign-in cookie remains HttpOnly and SameSite=Lax. Production uses a Secure, host-only cookie over HTTPS. Sessions have an eight-hour lifetime. Session revocation deletes their server-side records. An in-flight request authorized before revocation may still finish.
- **Email setup:** the new account email provider is disabled by default and independent of existing clinic callback emails. Use `ACCOUNT_EMAIL_PROVIDER=resend`, `ACCOUNT_EMAIL_APPROVED=true`, a verified sender in `ACCOUNT_EMAIL_FROM`, the backend-only `ACCOUNT_RESEND_API_KEY`, an HTTPS `ACCOUNT_EMAIL_ORIGIN` present in `CORS_ORIGINS`, and a dedicated 32-byte random hex `ACCOUNT_EMAIL_SECRET`. Rotating that secret invalidates pending links. Set `ACCOUNT_VERIFY_MINUTES`, `ACCOUNT_RESET_MINUTES`, and `ACCOUNT_INVITE_HOURS` to tune expiry. Invite language can be selected in the admin form. English is the default.
- **Queue and privacy:** the backend polls PostgreSQL for account email jobs. Retries are bounded and reuse a provider idempotency key. Stale worker claims can be recovered. Keep at least one backend worker running and monitor exhausted jobs. An account-link URL uses a fragment and the app removes it from the address bar. The database stores only the link digest, while the backend can regenerate the delivery token with the dedicated secret. Keep provider link tracking, third-party page scripts, analytics capture, request-body logging and proxy logging of credentials disabled for these flows. Review data handling, access, retention, provider agreements and applicable privacy requirements before enabling external delivery. Provider acceptance does not establish delivery or compliance. [Resend idempotency keys](https://resend.com/changelog/idempotency-keys)
#### Test phone and email verification locally

Use a local PostgreSQL development database and fictional patient accounts with an `@example.test` address. In the Git-ignored `backend/.env`, set:

```dotenv
NODE_ENV=development
ACCOUNT_EMAIL_PROVIDER=mock
ACCOUNT_EMAIL_APPROVED=false
ACCOUNT_EMAIL_ORIGIN=http://localhost:5173
# ACCOUNT_EMAIL_SECRET must contain 64 random hexadecimal characters.
SMS_ENABLED=true
SMS_PROVIDER=mock
SMS_EXTERNAL_APPROVED=false
SMS_WORKER_ENABLED=false
```

Generate a dedicated local secret with `openssl rand -hex 32` and save it as `ACCOUNT_EMAIL_SECRET` in that file. Include the exact frontend origin in `CORS_ORIGINS`. Use the same hostname and port in the browser throughout the flow. Password reset, email verification, and patient invitation links share this origin. Restart the backend after changing it and request a fresh link if an earlier email points to the old port. The backend runs with `npm run backend:dev` and Vite with `npm run dev -- --port 5173 --strictPort`. Run `npm run db:migrate` first if the local database needs migrations.

1. **Email.** Register at `/register` as `patient@example.test`. While signed in as that patient, run `npm run dev:account-link -- patient@example.test verify` from the project root. Open the printed URL in the same browser profile and click **Verify email**. **Account → Account Security** shows **Verified**. The mock discards mail and the CLI prints the current link on demand. It works only in development with the mock configured, a loopback frontend and database, and a fictional `.test` patient account. Keep the printed link private.
2. **Email resend.** Before verifying, open **Account Security**, wait at least one minute from the previous request, and click **Resend verification email**. Run the same CLI command again. The previous link is invalidated. The default verification-link lifetime is 24 hours.
3. **Phone.** Open **Account → SMS Preferences**, enter `+1 212 555 0100`, then click **Save Preferences** and **Verify Number**. The local fixture code is `000000`. Enter it, click **Verify code**, and check the **Verified** badge. Verification does not grant SMS consent. To test an invalid code, enter `111111`. After one minute, **Request another code** starts a fresh challenge with the same fixture code. To test expiration in the browser, wait just over 10 minutes before submitting the code. Use a different fictional 555-01xx number if another test account already verified the example number.
4. **Password recovery.** Sign out, choose **Forgot your password?**, and submit the same email. Run `npm run dev:account-link -- patient@example.test reset`, open the URL, and submit a new password. Sign in with the new password. A reset link is single-use and expires after 30 minutes by default.

#### Test a patient invitation locally

1. With the above mock configuration, run `npm run backend:build` if the backend is already running. Sign in as the local administrator, open the intended fictional profile under **Admin → Patients → Account Linking**, and confirm its invitation address is `emma@example.test`.
2. For an existing pending invitation, run `npm run dev:account-link -- emma@example.test invite` from the project root. This prints the current valid invitation URL and does not change the invitation. If there is no valid pending link, use **Send invitation** or **Resend invitation** on that same profile and run the command again. Use the administrator flow for replacements so the existing cooldown, revocation and audit logging apply. When multiple active invitations match the address, review the profiles and revoke any unintended invitations before retrieving a link.
3. Use a separate Chrome profile or private window for Emma. Sign in or register with the exact invitation email. Verify her email via `npm run dev:account-link -- emma@example.test verify` before clicking **Accept invitation**. When testing against a separate clinic-created profile, leave the registration profile empty so the existing linking conflict checks can run.
4. After acceptance, verify **Treatment History** still denies access. In Emma’s **Account Security → Patient Identity Verification**, click **Generate linking code**. In the administrator browser, return to the same profile’s **Account Linking** page. For this fictional local test, enter the displayed eight-digit code, check **I verified this patient’s identity in person**, then click **Approve account linking**.
5. Reload Emma’s **Treatment History**. A published visit should now appear. To verify privacy, use a fictional published visit containing a private clinical note and a separate unpublished draft. Confirm neither the note nor the draft appears in the patient account.

Invitation URLs are visible only through the local development CLI for fictional `.test` recipients and the configured mock. Keep the printed links private. The command does not approve identities, grant access, or deliver email.

For repeatable expiration and rate-limit checks, migrate a disposable PostgreSQL database and build the backend, then run `npm run backend:test:sms` and `npm run backend:test:account-security` with `AUTH_TEST_DATABASE_URL`. These tests use simulated delivery and do not require provider credentials.

## Project roadmap

Treatment catalog and clinic schedule management accompany the existing booking and patient portal features. The requirements below describe the broader roadmap. Build and test one feature at a time, reuse existing components and services, and keep one Express backend and one PostgreSQL database.

### Authentication

The platform must support secure sign-in with two roles, `ADMIN` and `PATIENT`. Use secure, HttpOnly cookies for authentication.

### Patient dashboard

- Personal profile.
- Upcoming and past appointments.
- Treatment and visit history.
- Personalized morning and evening skincare routines.
- Published treatment recommendations.
- Private before-and-after photos.
- Messages and notifications.

### Admin dashboard

- Manage patient profiles and view appointment and treatment history.
- Create a visit record after each consultation, including skin assessments and treatments performed.
- Create and update personalized skincare plans.
- Upload private before-and-after photos.
- Save visit records and skincare plans as drafts, then publish patient-facing information and recommendations to the selected patient's dashboard.
- Keep private clinical notes separate from patient-facing information.

Publishing a visit record or skincare plan makes its patient-facing content available in the selected patient's personal account. Drafts and private clinical notes remain restricted to administrators.

### Security and privacy

- Allow patients to access only their own records. Enforce authentication, role permissions, and record ownership on the backend.
- Protect medical information and patient photos. Serve private files through access-controlled endpoints and keep them out of public URLs.
- Preserve treatment history by creating a separate record for each visit.
- Keep sensitive medical information out of SMS notifications.
- Identify applicable healthcare privacy requirements and verify the required safeguards before production deployment.

### Future enhancements

- Voice-to-text for administrator notes.
- AI-assisted recommendation drafts that require administrator approval before publication.
- SMS notifications when a new skincare plan is published.

## Test authentication locally

1. In `backend/.env`, set `AUTH_JWT_SECRET` to a private, randomly generated 32-byte key encoded as 64 hexadecimal characters. Generate one with `openssl rand -hex 32` and keep it out of Git. For local HTTP only, set `AUTH_COOKIE_SECURE=false`. Add the exact frontend origin to `CORS_ORIGINS` if it differs from the template. Use one hostname consistently when developing locally.
2. Start PostgreSQL, run `npm run db:migrate`, then run `npm run api` and `npm run dev` in separate terminals.
3. Open the profile icon (inside the hamburger menu on mobile). Choose **Create an account** and register with synthetic details. The new patient lands on `/account`. Refresh to verify session restoration, try opening `/admin` as the patient, then sign out and verify that `/account` redirects to sign-in.
4. To create the first local administrator, build the backend and run the seed from a Bash or Zsh terminal with synthetic credentials:

   ```sh
   npm run backend:build
   export ADMIN_FULL_NAME='Local Test Administrator'
   export ADMIN_EMAIL='admin@example.test'
   read -rs ADMIN_PASSWORD
   export ADMIN_PASSWORD
   npm run db:seed-admin
   unset ADMIN_PASSWORD ADMIN_EMAIL ADMIN_FULL_NAME
   ```

   Enter a strong password of at least 12 characters and at most 72 UTF-8 bytes at the hidden prompt. Sign in at `/login` and verify the redirect to `/admin`. The seed preserves an existing administrator's credentials and refuses to promote a patient who already uses that email.

The API issues an eight-hour JWT in a host-only HttpOnly cookie with `SameSite=Lax`. Secure cookies are the default and are mandatory in production. Logout removes the server-side session. Auth mutations require an exact, trusted `Origin` from `CORS_ORIGINS`; configure HTTPS origins for production. Authentication limits run per source IP within the Express process. In a proxied deployment, configure trusted proxy boundaries and rate limiting for that topology.

The authentication integration test requires a disposable migrated PostgreSQL database. After `npm run backend:build`, set `AUTH_TEST_DATABASE_URL` to that database and run `npm run backend:test:auth`. The test creates its own synthetic accounts.

### Guest records

An account email verification does not claim a guest appointment or order. Any future claim must verify the specific guest record.

## Admin dashboard

Start PostgreSQL, apply `npm run db:migrate`, and start `npm run api` and `npm run dev` in separate terminals. Use the administrator seed described above if you need a local admin. Sign in at `/login` to open `/admin`. The admin area has its own sidebar and header. Patients continue to use `/account`.

- **Dashboard** shows live figures, today's non-cancelled schedule in clinic time, and the five latest contact messages.
- **Appointments** supports search, status filters, and pagination. Pending appointments can be confirmed or cancelled. Confirmed appointments can be completed or cancelled. Records remain in the list after their status changes. Cancelling frees the slot on the server. The public calendar refreshes availability while open.
- **Messages** supports read/unread filters and pagination. Open a message to see its content and change its read status.
- **Callback Requests** supports pagination and filtering by Pending, In progress, or Completed. The processing status tracks staff work separately from SMS and email notification attempts. Existing callback records begin as Pending.
- Treatments, Shop, and Settings are available. Orders includes the new order management workflow.

All admin APIs require an authenticated `ADMIN`. Administrative changes are saved with the record ID, the previous and new status, the administrator ID, and the timestamp. The existing booking exclusion constraint remains in effect.

To test locally, create fictional appointment, contact, and callback submissions from the public site, then sign in as an administrator and update each record. Check that guests and patients cannot open admin screens or use admin endpoints. For the automated suite, use a disposable migrated database, set `AUTH_TEST_DATABASE_URL`, build with `npm run backend:build`, and run `npm run backend:test:admin`.

## Patient profiles and appointments

Run `npm run db:migrate`, then start `npm run api` and `npm run dev`. Use only synthetic information when testing.

- **Patient account:** Register at `/register` and open `/account`. In **My Profile**, change the name and phone number. The account email is read-only. While signed in, book a test appointment and check **My Appointments**. The upcoming and past/closed views only include appointments linked to that session's profile.
- **Admin:** Sign in with an administrator account and open **Patients**. Search, create a clinic profile, and open a patient's detail page. Edit contact information or open **Appointments** to see that profile's linked bookings. The audit log records the administrator, time, and fields changed. It does not store the values of those fields.
- **Automated checks:** Build the backend, apply migrations to a disposable database, set `AUTH_TEST_DATABASE_URL` to that database, and run `npm run backend:test:patients`.

The migration creates one profile per existing `PATIENT` account. An account owns its name and email, while the patient profile stores the phone number and its separate patient ID. A clinic-created profile can store an independent name, email, and phone without an account. New bookings made while signed in are linked server-side to the patient's profile. Existing appointments and bookings made as a guest keep their original records and remain unlinked, even when email addresses match. Private messages require an additional clinic-verified account check. Treatment history, skincare plans, and private photos are described below.

### Future account changes

Email changes and merging populated or conflicting patient profiles require a separately approved clinic workflow. Existing links are kept intact during the email-verification rollout.


## Test treatment history and skincare plans locally

Apply the migration with `npm run db:migrate`, then start `npm run api` and `npm run dev` in separate terminals. Use synthetic information throughout the test.

1. Register a fictional patient and complete email verification and the in-person identity check. Sign out and sign in as an administrator.
2. In **Patients**, open that patient’s profile and choose **Treatment History**. Create a visit draft, enter patient-facing information and a separate private note, then save. Use **Preview saved visit** and **Publish visit**. To correct a published visit, create a correction draft from its read-only record. Publication keeps both versions in the history.
3. In **Skincare Plan**, create a draft, add morning and evening steps, and save. Use **Preview saved plan** and **Publish plan**. Publishing a second plan archives the previous active plan while retaining its content and original publication date.
4. Sign in as the patient. Open **Treatment History** and **My Skincare Routine**. Verify that the published visit, recommendations, and ordered routines appear, and that private notes and drafts are absent. Open a previous plan to confirm that its original steps are still available.

Appointment and visit associations are verified against the selected patient. Patient queries derive ownership from the authenticated session and select only published, patient-facing fields. Clinical responses use `Cache-Control: no-store`. Sensitive query data is held in memory and cleared on logout or account changes. Clinical notes live in a separate table. Audit entries record the actor, record ID, timestamp, and event without storing clinical text. Care-plan publication locks the patient row and uses a PostgreSQL partial unique index to enforce one active plan.

To run the clinical integration suite, build the backend, migrate a disposable PostgreSQL database, set `AUTH_TEST_DATABASE_URL` to that database, and run `npm run backend:test:clinical`.

## Private patient photos

Run `npm run db:migrate`, then start `npm run api` and `npm run dev`. Use synthetic images and fictional verified accounts when testing.

1. In **Admin → Patients → Before / After Photos**, choose up to eight JPEG, PNG, or WebP images per batch. Check the local previews, then set each photo’s date, type, angle, optional visit, and optional patient-facing description.
2. Select **Save photo drafts**. Publish each photo you want the patient to see. The administrator can view drafts and compare two photos from the same patient.
3. Sign in as the selected patient. Open **Before / After** to see the newest-first timeline, filter by date or angle, open a larger preview, or compare two photos side by side. The patient sees associated visit dates only for published visits.

### Storage and deployment

- Development defaults to the Git-ignored `data/patient-photos/` directory. Vite explicitly denies access to `data/`. The backend can use a different private directory via `PATIENT_PHOTO_DIR`. Keep the directory outside static document roots and deployment artifacts.
- Uploads are capped at 8 MB per file, 6,000 pixels per side, and 24 megapixels. The server checks file signatures and decodes each still image. It stores a WebP copy with the correct orientation, up to 2,400 pixels on the longest side, with source metadata such as EXIF and GPS removed. Original names and original image files are not stored.
- Authenticated API endpoints check the administrator role or the patient's ownership and publication status on every image request. Responses use `Cache-Control: no-store`. Object keys are random and remain server-side. Audit events contain identifiers, actors, and timestamps rather than photo contents or descriptions.
- For production, implement the storage interface with a private object store. Use least-privilege application access, block public access, serve images through an access-controlled API, and encrypt traffic and stored objects. Coordinate encrypted backups of PostgreSQL and the photo store, and test restoring both together.
- Before production use, define the clinic's retention and authorized deletion workflow, including how to handle backup expiration, storage versions, retention holds, and orphaned objects. Keep a photo's audit history separate from its contents. Public use requires a separate, explicit consent workflow. Publishing a photo here makes it available only in the patient's personal account.

For automated testing, build the backend, migrate a disposable database, set `AUTH_TEST_DATABASE_URL`, and run `npm run backend:test:photos`. The suite generates synthetic images and uses temporary storage.

### Patient-submitted skin progress photos

Verified patients can open **Patient Portal → Before / After → Submit Skin Progress**, choose files or use their camera, select an angle, and add optional comments. The camera requires HTTPS outside localhost and device permission. **Send to Clinic** confirms before uploading. Each file is sent separately, so a failed file can be retried without re-sending completed files. Submission history shows **Pending Review**, **Reviewed**, or **Added to Timeline**.

Staff receive an in-app notification linking to **Admin → Patients → Before / After → Patient Submitted Photos**. Open a submission to inspect the image and comments. **Mark Reviewed** records the review. **Reply in Messages** opens the existing private messaging flow. **Add to Timeline** requires a separate confirmation after review and publishes a Progress photo using the submission date in UTC. Submission comments stay in the submission history. The admin timeline identifies patient-submitted and clinic photos separately.

Deploy migration **20261217100000_patient_photo_submissions** before deploying this workflow. The additional submission records reference the existing private photo storage. Patient reads and writes require a verified email and clinic-confirmed identity. Admin review and promotion require administrator access and are audited. The same decoder, 8 MB file limit, metadata stripping, and authenticated image delivery with no-store caching apply. Repeated uploads of the same sanitized image by the same patient resolve to the original submission. Promotion reuses the stored image and runs the existing private publication workflow. Submission alerts contain generic text and use the in-app queue. This workflow does not require external services.

Run **npm run typecheck**, **npm run build**, and **npm run backend:build**. Set **AUTH_TEST_DATABASE_URL** to a disposable migrated PostgreSQL database, then run **npm run backend:test:photos**, **npm run backend:test:clinical**, and **npm run backend:test:messaging**. Use fictional images and accounts to test camera or file upload, verification and ownership, duplicate retries, review, private messaging, and explicit publication.

## Daily skincare tracker

Apply `npm run db:migrate` and restart the API. Test with fictional accounts and products.

1. In **Admin → Patients → Skincare Plan**, edit a draft. Set **Tracker schedule** for each morning or evening step. Choose exact weekdays (all seven for daily steps), or an interval of 2–30 days starting on the plan's publication date in the clinic time zone. Publish the draft.
2. As that patient, open **Daily Skincare Tracker**. Mark a scheduled step complete or explicitly incomplete, save optional feedback, and reload or sign out and back in. Use the week controls to review earlier days.
3. As an administrator, open the patient's **Routine Progress** tab. Select a range of up to 93 days to see daily reports, weekly and monthly summaries, morning and evening percentages, and feedback.

The written frequency stays visible as guidance. The structured schedule controls the tracker. The migration recognizes legacy instructions such as “Daily” and “Every day.” Other legacy wording requires a new draft with explicit scheduling; existing published plans stay read-only.

Dates follow `CLINIC_TIME_ZONE`. A missing report on a scheduled step is **unreported**. Explicitly unchecked steps are **incomplete**. **Unscheduled** steps are excluded from the denominator. Percentages measure completed steps divided by scheduled steps. Weekly and monthly figures are limited to the selected date range.

After a plan replacement, earlier dates retain their original schedule. If a plan is replaced on the same clinic day, the newest plan is used for that day's main percentage and reports already logged against the earlier plan remain visible separately. Completion and feedback rows are private and scoped to the authenticated patient or administrator.

Run `npm run backend:test:routine` after building the backend and migrating a disposable PostgreSQL database configured through `AUTH_TEST_DATABASE_URL`.
