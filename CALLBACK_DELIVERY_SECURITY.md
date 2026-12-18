# Callback delivery security (H2)

## Evidence and scope

At 2943bbc, provider credentials and routing settings alone let a worker send a 30-day-old request to two recording transports. Email contained the submitted name and SMS contained the request ID. The legacy SQLite path also attempted both sends. These were fictional records and fake transports. No provider was contacted.

The public form still records the request and two alert rows atomically. Staff manage the request in the existing authenticated admin interface independently of alert delivery. The legacy SQLite service retains intake only. Neither patient SMS approval nor account email approval grants callback permission.

## Protected configuration

Start with both flags false as in backend/.env.example. Each channel requires the literal value true, its own UTC ISO timestamp ending in Z (at most millisecond precision), a separately approved clinic destination and complete provider configuration.

| Channel | Approval and activation | Approved pin must match | Provider settings |
|---|---|---|---|
| Email | CALLBACK_EMAIL_APPROVED, CALLBACK_EMAIL_ACTIVE_FROM | CALLBACK_EMAIL_APPROVED_RECIPIENT = VIVADERMA_CALLBACK_EMAIL | VIVADERMA_EMAIL_FROM, RESEND_API_KEY |
| SMS | CALLBACK_SMS_APPROVED, CALLBACK_SMS_ACTIVE_FROM | CALLBACK_SMS_APPROVED_RECIPIENT = VIVADERMA_CALLBACK_PHONE | TWILIO_SMS_FROM, TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN |

Use one plain mailbox (case preserved before @, lowercase domain) or one international number (+ and 8–15 digits, spaces and hyphens normalized). SMS sender and recipient must differ. Missing, malformed, mismatched or future settings disable that channel. Validate ownership, sender verification, provider credential formats and clinic authorization separately. Protect pins, flags and activation times with independent change approval. Anyone able to replace all settings can change the destination. Keep secrets in managed storage and out of source control.

## Backlog and delivery

The additive migration 20261218000000_callback_delivery_security adds the delivery state, SHA-256 policy fingerprint, unique opaque UUID key, due index and binding constraint. The existing request and channel identity remains intact. A fresh PostgreSQL migration succeeded. An upgrade fixture retained two accepted alerts with timestamps and attempts, quarantined two unsent alerts and left both request statuses PENDING. SQLite import also preserves acceptance and quarantines unsent rows.

The 30-minute limit treats alerts as prompts for recent work. It leaves room for all five retry delays (15 minutes 30 seconds total) and short interruptions while preventing a delayed flood after an outage. It is an operational choice, not a patient response deadline. Staff must monitor the admin inbox even when notifications are enabled. Activation is inclusive and the age cutoff is exclusive. Keep clocks synchronized across database and application hosts.

Only requests created under an active policy get PENDING alerts. Each alert binds to the normalized settings including sender, destination, credentials and activation time. The worker checks again immediately before transport. Requests before activation, in the future or at least 30 minutes old cannot send. A disabled worker sweep quarantines outstanding pending alerts including retries. Replacing a policy invalidates old bindings. Quarantine is terminal for automation.

For old jobs require documented clinic authorization and a restricted operator. Review aggregate counts, then use a reviewed parameterized transaction scoped to the approved rows to change only QUARANTINED to DISCARDED. Record the disposition in the restricted change record. Never reset, replay or delete requests as part of this procedure. For AMBIGUOUS outcomes, assume delivery may have occurred. An authorized operator should compare the restricted provider activity window, channel and available idempotency reference with the attempt time, record the outcome or uncertainty in the restricted ticket and have staff check the original admin request. Leave the alert out of the queue even if provider evidence is inconclusive. No automatic replay or administrative status change occurs.

The email subject is “New callback request”. Both bodies say “A new callback request is available. Sign in to the Viva Derma admin portal to review it.” No links, identifiers or request fields are included. Transport addressing is necessarily visible to the provider.

Workers claim one due job per channel per poll with row locking and SKIP LOCKED, committing SENDING before I/O. Resend gets a stable opaque idempotency key. No equivalent SMS guarantee is assumed. A 2xx means provider acceptance only. There are at most six attempts including the initial claim. Only explicit 429 rejection retries, with delays of 30, 60, 120, 240 and 480 seconds subject to the age limit. Other 4xx except 408 and 409 fail permanently. Timeouts, network errors, 408, 409, 5xx and expired 60-second claims are ambiguous and never automatically resent. Requests time out after 10 seconds and redirects are blocked. The final synchronous check rejects expired leases before calling transport. It cannot fence a paused process after that check, recall in-flight traffic or observe another replica’s configuration change. A crash can lose a notification. Exactly-once delivery is not guaranteed.

## Activation and rollback

1. Block provider egress, stop old workers including legacy instances, back up the database and verify recovery. Never run mixed versions. Old workers ignore quarantine. Plan migration locks and index creation for the actual table size.
2. Apply migrations and deploy with both flags false. Restart all replicas, verify synchronized clocks and allow a successful disabled sweep. Confirm zero pending jobs and investigate expired claims. Keep staff monitoring the admin inbox.
3. Obtain recorded approval per channel. Verify recipient control, privacy agreements, retention, sender identity, restricted egress, provider rejection and idempotency semantics in an approved sandbox. Set a fresh unique UTC cutover for every activation or reactivation. Never backdate or reuse a previous configuration. Roll out consistently and monitor sanitized counts and failure codes.
4. To disable or roll back, block egress first, disable flags, restart every replica and verify the disabled sweep. Environment file edits alone do not update running processes. An offline flag change cannot be observed and in-flight sends cannot be recalled. Keep old workers offline without credentials or network access. Retain the additive schema and correct forward.

The fingerprint is a deterministic digest of normalized settings including provider secrets. It discloses equality across rows, and weak inputs could be guessed offline. Require high-entropy credentials, restrict database and backup access, and never log fingerprints or delivery keys.

Follow SECURE_LOGGING.md for restricted diagnostics, retention and ingestion controls. Never capture provider bodies, destinations, headers or request data in alerts or traces. Monitor queue age, quarantine volume, ambiguous outcomes and worker errors. Live delivery, production configuration, access controls, monitoring and external sinks were not verified.

## Local regression

With Docker, PostgreSQL 17 image and dependencies available, build the backend with npm run backend:build and run npm run backend:test:callback-security twice. The test provisions disposable loopback PostgreSQL, uses fictional data and recording transports, and checks captured output for leaks. Also run npm run backend:test:secure-logging.
