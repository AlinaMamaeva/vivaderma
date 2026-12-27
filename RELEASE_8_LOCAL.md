# Release 8 local payment rehearsal

Start the existing synthetic Release 7 preview with RELEASE_8_LOCAL=true. Retain its isolated storage and credentials. Do not supply Stripe credentials, live flags, tax settings or external endpoints. The SDK transport rejects network calls. The UI simulates successful USD payments and refunds. The fixed 7.5% mock tax has no legal or geographic meaning. No card data is collected. The local ledger in data/mock-payments belongs only to this single-process test environment. Keep it with the synthetic database across restarts. Run the existing payment maintenance job for reconciliation.

Use npm run backend:build then node backend/test/run-functional.mjs release8 orders stripe. The separate Stripe suite drives signed test events, declines, expiry, cancellation, ambiguous provider outcomes and retries. The interactive preview intentionally has no inbound webhook or test-payment shortcut. Shipping and pickup settings must use fictional values. Live payment activation, provider configuration, tax validation and production reconciliation require separate acceptance.

Manual acceptance passed for the local simulation. No live charges or production activation were tested.
