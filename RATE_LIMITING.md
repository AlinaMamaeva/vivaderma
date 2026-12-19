# H5 — Rate limiting and abuse prevention

Final H5 security review including the approved email-first registration and recovery privacy changes in the isolated `fix/rate-limiting` worktree, based on `a047f9ec20decf813d668ba3d3a15248c5972f23`. Commit and main application deployment require separate approval.

## Original finding and inventory

PROJECT_AUDIT.md identified uneven public intake protection. Contact allowed five requests per minute using a process-local IP map with no cardinality cap. Callback and appointment availability/booking lacked route throttles. Credential, session, MFA, account-security, messaging, SMS, writing, cart, checkout and Stripe user flows used process-local IP maps (up to 10,000 keys per map) with a common reset boundary. An attacker could burst across the boundary, spread requests across instances or IP addresses, and create false lockouts for users behind a shared proxy or NAT. Proxy topology was implicit. Anonymous cart and catalogue reads, guest lookup, clinical image operations and administrative APIs also lacked suitable shared budgets.

Existing defenses retained:

- H1 fixed-label logging and sanitized responses, payload limits and request correlation.
- H2 delivery approvals, durable claims, duplicate prevention, retry bounds and signed provider webhook handling.
- H3 trusted origin, signed sessions, MFA challenge expiry and per-staff lockout, recovery codes, step-up scope, role and data ownership checks.
- H4 immutable verified storage, authorization and post-read session check, private no-store delivery, four in-flight photo operations per process, two browser downloads, bounded PHOTO_BUSY retries and private URL invalidation.
- SMS verification phone-level throttle, message/identity verification limits, voice three-operation concurrency gate, writing daily PostgreSQL quota, order idempotency and reservations.

The old legacy HTTP server is not the running Express API. Its public intake does not use these shared counters. Keep the legacy process unexposed. The production edge topology and upstream request limits were outside local verification.

## Architecture

PostgreSQL is already required for the protected operations. One indexed, parameterized INSERT ... ON CONFLICT statement implements GCRA (generic cell rate algorithm) using the database clock. Each successful admission advances the theoretical arrival time, with a burst allowance and continuous replenishment. The conflict update samples the database clock after acquiring the row lock, so queued arrivals use current database time. Rejected requests do not extend the bucket. The conflict update serializes competing admissions for the same bucket without a global lock. An expired bucket admits immediately even before cleanup. Independent processes share the same state when configured with the same secret and database.

Redis with an atomic script could reduce PostgreSQL write and lock load at higher traffic, but adds availability, security, backup and operational dependencies. No new service is needed for this clinic's local application. In-memory enforcement alone would fragment state across replicas. Do not use the process-local gates as distributed rate limits.

Each policy has 65,536 keyed slots derived from HMAC-SHA-256 with a policy-specific domain and a shared secret. The database stores a fixed policy name, integer slot and next-admission timestamp only. Email is normalized using the account schema. Complete credential, signup request, intake, recovery and token input validation precedes target charging; malformed requests still spend their network budget. Trusted-origin checks precede recovery and checkout network charging. Actor identifiers come from authenticated server state. Anonymous carts use network identity, because guest cookies can be regenerated. Challenge and reset tokens are syntactically validated and HMAC-derived; no token, password, raw network address or account identifier is stored. IPv4-mapped IPv6 is normalized to IPv4 and IPv6 uses a /64 prefix to prevent trivial address rotation. Finite slots bound cardinality per policy even under distributed arbitrary inputs. There are 55 static policies, giving a theoretical maximum of 3,604,480 logical rows. Different identities can occasionally collide, so some false throttling is possible; the keyed slot makes targeted collisions harder. The cap is on logical rows, not on physical PostgreSQL dead tuples or index/WAL size.

The expiration index supports batches of at most 1,000 fully refilled rows every 10 seconds per API process. SKIP LOCKED avoids waiting for active buckets. Cleanup is coalesced per process and skips scheduling when all four limiter slots are occupied. The limiter uses a separate PostgreSQL pool with four connections and at most 12 outstanding admissions per API process, including queued operations. Its connection acquisition deadline is 1,000 ms, server lock timeout 750 ms, server statement timeout 1,500 ms, and client query timeout 2,000 ms. Counter errors and saturation reject protected work with 503 and Retry-After; timed-out pool clients are retired. The main application Prisma pool and existing three-second timeout remain unchanged. Credential hashing and AI writing have local non-queueing gates of eight and four operations respectively; release waits for the operation to settle. These are additional to shared frequency and existing provider quotas. Never retry expensive failed operations automatically.

No credentials, auth state, clinical data, provider payloads, paths or raw identifiers are emitted by the limiter. API logs record only fixed event labels. A 429 has the safe message "Too many requests. Please wait and try again." Retry-After is a conservative replenishment interval; competing traffic may consume the next admission. It is not a guarantee of available capacity. Work-capacity or storage errors return 503 and a short retry hint. The client disables immediate query retries for these errors, preserving the existing H4 PHOTO_BUSY-specific scheduler. Authenticated logout and explicit session revocation remain usable if the limiter table is unavailable. Actor limiting runs before the H3 audit gate to prevent a throttled actor from repeatedly generating staff audit writes. Regular admitted requests retain the original H3 audit, permission and step-up checks. An unauthenticated syntactically valid MFA challenge cancellation is network-throttled before its database mutation.

## Complete active API policy

All counts below describe a burst and its continuous replenishment interval, not a fixed reset window. Prefixes are relative to /api. Layered limits both apply. Actor means a server-authenticated user, or network fallback where the route supports anonymous access. Network means trusted IPv4 or IPv6 /64. Short windows preserve normal UI bursts; longer credential and recovery windows reduce guess and notification abuse. Protected groups have a generous network ceiling before authentication and separate actor ceiling after authentication. Authenticated staff and account-security routes also use the shared 900/min network ceiling, except for privacy-critical session revocation. Login, public recovery and MFA verification use their separate network budgets. This accommodates simultaneous clinic staff/patients and normal polling. It is not a single global throttle.

| Endpoints | Policy (burst / time) | Rationale |
|---|---|---|
| POST /auth/login | Credentials network 60/15 min; normalized email 12/15 min; malformed login network 12/15 min; credential work 8/process | Independent of signup budget. |
| POST /auth/register | Registration network 60/15 min; normalized email 5/15 min, valid request only; malformed registration network 12/15 min; intake work 4/process | Generic 202 and bounded email intake. |
| POST /auth/register/verify, /register/complete | Proof network 120/15 min; token 20/15 min; completion gate 8/process | Independent proof token admission and verified completion. |
| GET /auth/me | Network 600/min; actor 180/min | Normal session polling, pre-preview checks and shared network traffic. |
| POST /auth/logout | Unauthenticated, valid-shape MFA challenge cancellation network 60/min; authenticated revocation exempt | Protect challenge lookup/update while keeping privacy-critical logout available. Invalid or absent anonymous challenge does not cause that update. |
| POST /auth/staff/verify | Network 60/15 min and challenge 20/15 min | MFA brute-force and audit costs; H3 staff lockout and challenge expiration still apply. |
| POST /auth/staff/step | Protected network 900/min; actor 20/15 min | Step-up attempts; existing H3 restrictions unchanged. |
| POST /auth/staff/activity | Protected network 900/min; actor 120/min | Staff activity events, without changing idle expiry. |
| POST /auth/staff/codes, /auth/staff/manage/:id | Protected network 900/min; security actor 8/15 min | Sensitive management and recovery-code operations. |
| POST /auth/security/forgot-password | Network 40/15 min; normalized email 8/15 min; intake work 4/process | Uniform asynchronous durable intake for existing and unused addresses. |
| POST /auth/security/reset-password | Network 40/15 min; valid-shape reset token 20/15 min; credential work gate | Limits reset attempts across source addresses. |
| POST /auth/security/resend-verification, /password | Protected network 900/min; security actor 8/15 min; credential work gate for password | Protect delivery and hashing while preserving step-up. |
| POST /auth/security/verify-email | Protected network 900/min; actor 20/15 min | Verified email token attempts. |
| GET /auth/security/settings, /invitations | Protected network 900/min; actor read 600/min | Account settings and invitation list. |
| POST /auth/security/invitations/accept, /invitations/:id/code | Protected network 900/min; actor link 20/15 min | Invitation link/code abuse. |
| DELETE /auth/security/sessions, /sessions/:id | Auth, origin and owner checks; limiter exempt | Privacy-critical revocation. |
| GET /health | No user limiter | Health probe; separately verify database migration and limiter readiness. |
| POST /contact | Network 5/min; validated normalized email intake 6/15 min | Preserve intake protection and bound repeated submissions. |
| POST /callbacks | Network 8/min; validated normalized email intake 6/15 min | Public intake and notification queue cost. |
| GET /appointments/availability | Network 120/min | Allows date/treatment browsing, bounds expensive availability work. |
| POST /appointments | Network 20/min; booking actor/network 8/15 min; validated normalized email intake 6/15 min | Slot abuse and distributed contact identity abuse. |
| GET /clinic/hours, /treatments, /shop/products, /shop/products/:slug, /shop/categories | Shared catalogue network 240/min | Typical catalogue navigation with a generous allowance for shared networks. |
| GET /treatments/:id/image, /shop/images/:imageId | Public image network 480/min | Multiple product and treatment images without a restrictive per-page cap. |
| GET/POST/PUT/DELETE /cart and /cart/items routes | Network 300/min; read or write actor/network 120/min | Cart polling and rapid quantity edits; anonymous cookie regeneration cannot reset limits. |
| GET /checkout/options | Checkout network 120/min | Bound anonymous checkout lookups. |
| POST /checkout/review | Checkout network 120/min; owner 60/min | Review recalculation while changing delivery or cart. |
| POST /checkout/orders | Checkout network 120/min; owner 15/min | Order/reservation creation. |
| GET /checkout/guest-orders/:id | Network 60/min; unchanged access-code check | Guessing protection while keeping retry/retrieval available. |
| GET /stripe/pending, /stripe/orders/:id | Checkout network 120/min; owner 60/min | Payment status polling. |
| POST /stripe/sessions, /stripe/orders/:id/resume, /cancel | Checkout network 120/min; owner 20/min | Expensive payment state transitions. |
| POST /stripe/webhook, POST /sms/twilio/status/:attemptId, /inbound | Signature validation, bounded bodies and existing event processing/deduplication; exempt from patient limits | Retries and provider source networks differ. Edge protections and provider-specific monitoring needed. |
| /account, /admin, /orders and /notifications | Network 900/min; authenticated read 600/min, mutation 180/min | Broad protected group flood ceiling plus per-account isolation. Applies even to unmatched nested routes at the network boundary. |
| GET /account/photos/:id/content, /photo-submissions/:id/content and /admin/patients/:id/photos/:id/content, /photo-submissions/:id/content | Protected group limits plus actor 240/min; H4 4/process | Supports a 24-photo gallery, previews and bounded retries without excessive throttling. |
| POST /account/photo-submissions, /admin/patients/:id/photos | Protected group limits plus actor 24/min; H4 4/process before multipart parsing | High memory and storage cost. |
| POST /admin/patients/:id/photos/:id/publish, /photo-submissions/:id/review, /add-to-timeline | Protected group limits plus actor 60/min | Review and publication. |
| POST /admin/patients/:id/invitations | Protected group limits plus actor 8/15 min | Bound invitations and mail delivery. |
| DELETE /admin/patients/:id/invitations/:id, POST /invitations/:id/link | Protected group limits plus actor 20/15 min | Link issuance and invitation revocation. |
| POST /account/messages and /admin/patient-messages conversation/verify/message/read routes, /notifications read/read-all | Protected group limits plus message mutation actor 60/min; verification actor 20/10 min | Messaging frequency, notification writes and verification attempts. |
| POST /admin/patient-messages/conversations/:id/voice | Actor 12/min plus protected group limits and existing three-operation voice gate | Audio processing/provider cost. |
| POST /admin/writing/suggestions | Actor 12/min plus protected group limits, 4/process gate and existing clinic daily quota | Model usage and latency. |
| PUT /account/sms | Actor 20/min plus protected group limits | Preference changes. |
| POST /account/sms/verification, /verification/check | Actor 5 and 20/10 min respectively; existing phone throttle | Delivery and verification abuse across IPs. |
| POST /admin/sms/trigger, /:id/retry | Actor 20/min plus protected group limits | Explicit provider operations. |
| PUT /admin/treatments/:id/image, POST /admin/shop/products/:id/images, PUT /admin/shop/products/:id/images/:imageId | Actor 24/min plus protected group limits | Public image upload processing. |
| POST /admin/orders/:id/test-payment, /refunds | Actor 20/min plus protected group limits; refunds also checkout network 120/min | Payment/refund changes, provider and audit cost. |

Remaining protected routes inherit the group limits. This includes account profile, appointments, visits, care plans, routine reads and writes, photo and submission lists, messages and SMS preference reads; admin dashboard, appointments and schedule, contacts and callbacks, patients and clinical records, routines, treatments/categories, clinic schedule, shop products/categories/images/inventory, orders/shipping, notifications, patient messaging, SMS configuration/preview and writing settings; customer order lists and detail.


## Approved registration and recovery privacy resolution

The previous review found a direct registration account-enumeration issue and a recovery timing difference. The original registration created an unverified account/session for an unused email (201 and a cookie) but returned 409 EMAIL_IN_USE for an existing email. Previous H5 sample duplicate/fresh registration p50s were 264.06/278.30 ms; the HTTP response distinction was decisive. Known/unknown recovery had empty 204 responses but performed unequal account lookup/lock/delivery work (prior local known p50/p95 6.52/20.52 ms vs unknown 4.02/7.10 ms).

These paths have been changed within the expressly approved scope.

### Signup and API behavior

| Step | Final behavior |
|---|---|
| Email request | POST /api/auth/register accepts a normalized email and optional language only. Existing and unused valid addresses receive the same generic 202 JSON, no redirect and no cookie. No user, patient profile or session is created. |
| Check email/resend | The page shows a generic confirmation, supports another request and a different address, and uses the existing typography and accessible controls. Recent intake/delivery is deduplicated; ordinary throttling and storage failure are generic. |
| Asynchronous delivery | Only the worker looks up an email. An unused email gets a 30-minute registration proof. An existing account gets neutral sign-in guidance, without a signup token, automatic reset, role change or session. Existing-account guidance is deduplicated for 15 minutes. |
| Link proof | /complete-registration consumes proof from the URL fragment into component memory and removes it from browser history. Same-tab replacement links are consumed too. POST /api/auth/register/verify returns 204 for usable proof and generic 400 for invalid, expired, replayed, wrong-purpose or stale proof. No account/session is created at this step. |
| Complete details | POST /api/auth/register/complete accepts only a bound token, name and password; the browser also confirms matching passwords. It rechecks expiry, purpose, email and availability under an email-scoped transaction lock and email uniqueness constraint. |
| Safe session | The successful transaction consumes the proof, creates precisely one verified PATIENT and a new separate patient profile, and revokes other pending signup proofs for that address. Only afterward does the existing secure session issuance path return 201 and a cookie. No existing user, password, role, session or patient association is overwritten. Existing invitation and in-person H3/H4 identity requirements still apply. |

New signup proof is derived with HMAC from the existing independent account-email secret, random action ID, registration purpose and normalized email; only its SHA-256 digest is persisted. Historical verification, recovery and invitation derivations remain byte-compatible. The completion request does not accept a supplied email, role, or historical profile ID. Invalid proofs do not trigger password hashing, valid password work is bounded, and email availability is transactionally rechecked. Tests proved that modifying the action's stored address invalidates its proof; two concurrent distinct valid tokens create a single user and replay is rejected. A historical patient profile and appointment matching the email remained unchanged/unlinked, and a stale registration proof could not overwrite an administrator created between request and completion.

Password recovery keeps its identical empty 204 contract. The request path does not query users, lock accounts, create reset tokens, enqueue provider jobs or dispatch notifications synchronously. The asynchronous worker looks up the address and creates a reset action only for an eligible existing account. A public resend no longer invalidates active reset proofs; successful password reset still revokes all remaining reset tokens and sessions. Existing authenticated verification and invitation flows for historical accounts are preserved.

### Bounded intake and notification abuse

- New account_email_intake table uses an exact full HMAC key per kind/email, plus the email needed for delivery, language, timestamps and retry state. It stores no raw signup/reset token or password. Sixty-four keyed shards × 128 rows × two purposes give a logical maximum of 16,384 intake rows. A short PostgreSQL try-advisory lock per shard/purpose fences insertion across instances without blocking on a busy shard; four local intake operations can be admitted at a time, without an application queue. The H5 independent limiter pool remains unchanged.
- Pending requests are coalesced and processed requests have a 60-second cooldown. Entries expire after 15 minutes. Workers claim up to 10 per 10-second tick using FOR UPDATE SKIP LOCKED. Account action/job creation and intake completion are atomic; a failed transaction is retried after 30 seconds up to five attempts, rather than starving other queued addresses. Cleanup removes expired intake and unused registration actions in batches of 1,000 and cancels expired pending signup/reset/access mail jobs even when providers are disabled. Account-linked action history is retained subject to normal retention policy. The existing mail service retains durable claim, idempotency and bounded dispatch retries.
- Valid signup requests and resends use a 60/15 min network budget and 5/15 min normalized email budget. Malformed signup requests have a separate 12/15 min network budget. Signup proofs use a 120/15 min network budget plus 20/15 min valid-token budget; sign-in retains its own separate 60/15 min network budget. Recovery keeps 40/15 min network and 8/15 min normalized email. Trusted-origin checks precede network and target consumption, and malformed payloads cannot occupy a victim's target slot.
- A distributed caller can consume an address's allowance with valid-looking requests. Such exhaustion does not change account lockout state, revoke existing proofs, or consume another actor's sign-in/proof allowance. Tests exhausted a signup-address budget and then completed a previously delivered token; exhausted a shared-network signup-request budget and then successfully signed in an existing account and completed a valid signup proof on the same network; and exhausted an email recovery budget while an older reset proof remained usable. Physical DB size and active provider capacity still require monitoring.
- Full shards, a locked shard, unavailable durable intake or exhausted local capacity fail safely with 503 and Retry-After, without confirming an unqueued request. Known/unused storage failures were identical. An injected failed job was backed off while a healthy address behind it completed. The queue contains exact identities, not fixed-slot identity collisions. The H5 rate limiter still uses independently bounded HMAC slots as previously reviewed.

### Privacy measurement and responsive interface

The dedicated privacy suite used 12 pre-existing and 12 unused addresses in interleaved fresh queue states. New local public response signatures matched status, body, cache-control, content type/length, cookie absence, redirect absence and retry metadata. Known and unused registration both returned 202, and recovery both returned empty 204. Throttled account targets returned identical generic 429; unavailable queue storage returned the same safe 503.

| Request | Known p50/p95/p99 ms | Unused p50/p95/p99 ms | Samples per group |
|---|---:|---:|---:|
| Registration | 6.38 / 8.21 / 8.21 | 6.36 / 9.89 / 9.89 | 12 |
| Password recovery | 6.80 / 14.15 / 14.15 | 6.40 / 7.80 / 7.80 | 12 |

A repeat after splitting signup network budgets measured registration p50 6.26/6.53 ms and recovery 6.72/6.49 ms. Known and unused addresses execute the same bounded durable-intake path. No fixed artificial delay is used. These small local distributions do not establish constant-time behavior across the Internet; queue deduplication, existing request history, shard contention, scheduling, shared worker/database load and rate-state activity can still affect observed latency. The former synchronous account-dependent lookup/lock/enqueue branch is removed from the public request path.

Mock worker tests captured 12 neutral access notifications for known signup addresses (no token), 12 registration proof emails for unused addresses, and 12 reset messages for known recovery addresses. Unknown recovery produced no reset action. No real email sender was invoked.

Chrome verified the actual built frontend at 1440, 820 and 390 px using intercepted fictional API responses. Email-only entry, generic confirmation, throttled resend/retry, changing the address, invalid/expired link, same-tab replacement proof, password mismatch, verified completion and navigation passed. Each checked screen fit the viewport without horizontal overflow. Actual API/DB ownership, token, worker and abuse behavior was verified independently through isolated HTTP integration tests. No production provider or main application was involved.

### Final pre-commit end-to-end Chrome verification

An additional actual 1440 px Chrome run served the final production frontend build over an isolated loopback reverse proxy to the real compiled H5 API and background workers. The test used a fresh disposable PostgreSQL 17 instance on a random loopback port with all 23 migrations and fictional accounts only. Development mock account email was enabled with provider approval false. All other external providers remained disabled. The test used the existing protected loopback mock-link command after the worker marked each notification sent. No API responses were intercepted or replaced and no credentials, token values, MFA factors or clinical data were recorded in this report. Loopback HTTP used development cookies; secure cookie behavior was covered by the preceding HTTPS-origin API security suites.

- New registration returned 202 and the same generic check-your-email screen as an existing administrator address, without a session or new user before proof. The existing account received a neutral access notification without a registration token.
- Real registration email link verification returned 204. Completion returned 201, created one verified patient, established a patient session and loaded the patient dashboard. Reopening the consumed link and opening a deliberately expired fictional link each returned 400 and displayed the generic invalid-link state.
- Patient password login and dashboard access passed. Real password recovery through the mock worker and link returned 204, accepted the new password and rejected the prior password.
- A pre-enrolled fictional OWNER administrator's password login returned an MFA challenge. The browser had no authenticated session before a valid authenticator code, and after MFA it loaded the administrator dashboard.
- All stages passed. Disposable test services and their temporary PostgreSQL instance were removed. A fresh read-only main H4 verification again matched the protected-resource baseline and reported zero insert/update/delete counter changes.

## Final security review

| Severity | Finding | Disposition |
|---|---|---|
| Critical | No Critical finding confirmed in the reviewed local implementation | None open in tested scope. |
| High | Direct signup enumeration and unverified address squatting | Resolved in the approved new flow: matching generic 202 with no cookie before proof; fresh accounts require email ownership, and existing accounts cannot be overwritten. |
| High | The limiter could occupy every core DB connection during a lock | Prior H5 fix preserved; independent four-connection limiter pool and bounded admissions. Forced lock test failed all 32 requested admissions closed with 503; core authenticated logout and explicit revocation completed in 14/14 ms. |
| Medium | Password recovery had measurable existence-dependent processing time | Synchronous account lookup removed and equivalent durable intake measured. Residual timing from load and queue history is possible; monitor externally under controlled conditions. |
| Medium | Distributed valid-looking requests may consume a victim's new-email allowance | Separate signup proofs, sign-in and request buckets; valid existing proof remains usable. No persistent account lock/invalidation from public request. Owner may still temporarily hit a target limit; edge controls and delivery health remain relevant. |
| Medium | Queue capacity, DB connection pressure, physical storage/WAL and failures | Exact bounded intake, retry/expiry cleanup, separate shared limiter pool and local work gates implemented. PostgreSQL still needs workload, backlog, autovacuum and connection monitoring. |
| Medium | Cross-origin or malformed targeted requests and audit-amplification ordering | Prior H5 corrections preserved and new routes tested against injected requests. |
| Medium | Compatibility of old and new signup APIs | Coordinated frontend/backend/worker/migration rollout required; old API allows the previous privacy flaw and old generated clients may not recognize new action kinds. |
| Medium | Remaining H5 operational limits | Shared-network and HMAC-slot false throttling, admin catalogue image memory cost, direct/legacy ingress, proxy topology, provider traffic, production concurrency and deliberately fail-closed privileged operations require the documented operational review. |
| Low | New link replacement and provider-disabled experience | Same-tab replacement fragments fixed and tested. UI generic acknowledgement does not promise delivery; mock/disabled mode intentionally has no real email. Real delivery and production ingress not validated. |

No unresolved Critical or High issue was identified in the tested local registration flow. The direct public enumeration behavior is resolved. The previous recovery timing branch is removed from the synchronous response path, with residual timing limits explicitly documented.


### Exact active API endpoint inventory

170 explicitly registered method/path pairs below. GET routes also admit HEAD through Express and use the same request budget. CORS preflight and unsupported methods do not execute endpoint handlers. Scope names correspond to the threshold table.

| Method and path (relative to /api) | Applied rate policies and relevant work caps |
|---|---|
| GET `/account/appointments` | protectedIp, actorRead |
| GET `/account/care-plans` | protectedIp, actorRead |
| GET `/account/messages/conversation` | protectedIp, actorRead |
| GET `/account/messages/conversations/:id` | protectedIp, actorRead |
| POST `/account/messages/conversations/:id/messages` | protectedIp, actorWrite, messageWrite |
| POST `/account/messages/conversations/:id/read` | protectedIp, actorWrite, messageWrite |
| POST `/account/messages/verify-code` | protectedIp, actorWrite, messageWrite, messageVerify |
| GET `/account/photo-submissions` | protectedIp, actorRead |
| POST `/account/photo-submissions` | protectedIp, actorWrite, photoUpload, H4 photo gate 4/process |
| GET `/account/photo-submissions/:id/content` | protectedIp, actorRead, photoDownload, H4 photo gate 4/process |
| GET `/account/photos` | protectedIp, actorRead |
| GET `/account/photos/:id/content` | protectedIp, actorRead, photoDownload, H4 photo gate 4/process |
| GET `/account/profile` | protectedIp, actorRead |
| PATCH `/account/profile` | protectedIp, actorWrite |
| GET `/account/routine` | protectedIp, actorRead |
| PUT `/account/routine/:date/feedback` | protectedIp, actorWrite |
| PUT `/account/routine/:date/steps/:stepId` | protectedIp, actorWrite |
| GET `/account/sms` | protectedIp, actorRead |
| PUT `/account/sms` | protectedIp, actorWrite, smsChange |
| POST `/account/sms/verification` | protectedIp, actorWrite, smsRequest |
| POST `/account/sms/verification/check` | protectedIp, actorWrite, smsCheck |
| GET `/account/visits` | protectedIp, actorRead |
| GET `/admin/appointments` | protectedIp, actorRead |
| GET `/admin/appointments/:id` | protectedIp, actorRead |
| GET `/admin/appointments/:id/schedule` | protectedIp, actorRead |
| PATCH `/admin/appointments/:id/schedule` | protectedIp, actorWrite |
| PATCH `/admin/appointments/:id/status` | protectedIp, actorWrite |
| GET `/admin/callbacks` | protectedIp, actorRead |
| PATCH `/admin/callbacks/:id/status` | protectedIp, actorWrite |
| GET `/admin/dashboard` | protectedIp, actorRead |
| GET `/admin/messages` | protectedIp, actorRead |
| GET `/admin/messages/:id` | protectedIp, actorRead |
| PATCH `/admin/messages/:id/read` | protectedIp, actorWrite |
| GET `/admin/orders` | protectedIp, actorRead |
| GET `/admin/orders/:id` | protectedIp, actorRead |
| POST `/admin/orders/:id/refunds` | protectedIp, actorWrite, paymentWrite, checkoutIp |
| PATCH `/admin/orders/:id/status` | protectedIp, actorWrite |
| POST `/admin/orders/:id/test-payment` | protectedIp, actorWrite, paymentWrite |
| GET `/admin/patient-messages/conversations` | protectedIp, actorRead |
| GET `/admin/patient-messages/conversations/:id` | protectedIp, actorRead |
| POST `/admin/patient-messages/conversations/:id/messages` | protectedIp, actorWrite, messageWrite |
| POST `/admin/patient-messages/conversations/:id/read` | protectedIp, actorWrite, messageWrite |
| GET `/admin/patient-messages/conversations/:id/voice` | protectedIp, actorRead |
| POST `/admin/patient-messages/conversations/:id/voice` | protectedIp, actorWrite, voice, voice gate 3/process |
| GET `/admin/patient-messages/patients` | protectedIp, actorRead |
| GET `/admin/patient-messages/patients/:patientId` | protectedIp, actorRead |
| POST `/admin/patient-messages/patients/:patientId/conversation` | protectedIp, actorWrite, messageWrite |
| POST `/admin/patient-messages/patients/:patientId/verify` | protectedIp, actorWrite, messageWrite, messageVerify |
| GET `/admin/patients` | protectedIp, actorRead |
| POST `/admin/patients` | protectedIp, actorWrite |
| GET `/admin/patients/:id` | protectedIp, actorRead |
| PATCH `/admin/patients/:id` | protectedIp, actorWrite |
| GET `/admin/patients/:id/appointments` | protectedIp, actorRead |
| GET `/admin/patients/:id/overview` | protectedIp, actorRead |
| GET `/admin/patients/:patientId/care-plans` | protectedIp, actorRead |
| POST `/admin/patients/:patientId/care-plans` | protectedIp, actorWrite |
| PATCH `/admin/patients/:patientId/care-plans/:id` | protectedIp, actorWrite |
| POST `/admin/patients/:patientId/care-plans/:id/publish` | protectedIp, actorWrite |
| GET `/admin/patients/:patientId/invitations` | protectedIp, actorRead |
| POST `/admin/patients/:patientId/invitations` | protectedIp, actorWrite, invitations |
| DELETE `/admin/patients/:patientId/invitations/:id` | protectedIp, actorWrite, link |
| POST `/admin/patients/:patientId/invitations/:id/link` | protectedIp, actorWrite, link |
| GET `/admin/patients/:patientId/photo-submissions` | protectedIp, actorRead |
| POST `/admin/patients/:patientId/photo-submissions/:id/add-to-timeline` | protectedIp, actorWrite, photoPublish |
| GET `/admin/patients/:patientId/photo-submissions/:id/content` | protectedIp, actorRead, photoDownload, H4 photo gate 4/process |
| POST `/admin/patients/:patientId/photo-submissions/:id/review` | protectedIp, actorWrite, photoPublish |
| GET `/admin/patients/:patientId/photos` | protectedIp, actorRead |
| POST `/admin/patients/:patientId/photos` | protectedIp, actorWrite, photoUpload, H4 photo gate 4/process |
| GET `/admin/patients/:patientId/photos/:id/content` | protectedIp, actorRead, photoDownload, H4 photo gate 4/process |
| POST `/admin/patients/:patientId/photos/:id/publish` | protectedIp, actorWrite, photoPublish |
| GET `/admin/patients/:patientId/routine-progress` | protectedIp, actorRead |
| GET `/admin/patients/:patientId/visits` | protectedIp, actorRead |
| POST `/admin/patients/:patientId/visits` | protectedIp, actorWrite |
| PATCH `/admin/patients/:patientId/visits/:id` | protectedIp, actorWrite |
| POST `/admin/patients/:patientId/visits/:id/correction` | protectedIp, actorWrite |
| POST `/admin/patients/:patientId/visits/:id/publish` | protectedIp, actorWrite |
| GET `/admin/settings/schedule` | protectedIp, actorRead |
| PUT `/admin/settings/schedule` | protectedIp, actorWrite |
| POST `/admin/settings/schedule/preview` | protectedIp, actorWrite |
| GET `/admin/settings/shipping` | protectedIp, actorRead |
| PUT `/admin/settings/shipping` | protectedIp, actorWrite |
| GET `/admin/shop/categories` | protectedIp, actorRead |
| POST `/admin/shop/categories` | protectedIp, actorWrite |
| PUT `/admin/shop/categories/:id` | protectedIp, actorWrite |
| GET `/admin/shop/images/:imageId` | protectedIp, actorRead |
| GET `/admin/shop/products` | protectedIp, actorRead |
| POST `/admin/shop/products` | protectedIp, actorWrite |
| DELETE `/admin/shop/products/:id` | protectedIp, actorWrite |
| GET `/admin/shop/products/:id` | protectedIp, actorRead |
| PUT `/admin/shop/products/:id` | protectedIp, actorWrite |
| POST `/admin/shop/products/:id/archive` | protectedIp, actorWrite |
| POST `/admin/shop/products/:id/images` | protectedIp, actorWrite, adminImageUpload |
| DELETE `/admin/shop/products/:id/images/:imageId` | protectedIp, actorWrite |
| PUT `/admin/shop/products/:id/images/:imageId` | protectedIp, actorWrite, adminImageUpload |
| PUT `/admin/shop/products/:id/images/order` | protectedIp, actorWrite |
| GET `/admin/shop/products/:id/inventory` | protectedIp, actorRead |
| POST `/admin/shop/products/:id/inventory` | protectedIp, actorWrite |
| GET `/admin/sms` | protectedIp, actorRead |
| POST `/admin/sms/:id/retry` | protectedIp, actorWrite, smsAdmin |
| GET `/admin/sms/preview/:patientId` | protectedIp, actorRead |
| GET `/admin/sms/settings` | protectedIp, actorRead |
| PUT `/admin/sms/settings` | protectedIp, actorWrite |
| POST `/admin/sms/trigger` | protectedIp, actorWrite, smsAdmin |
| GET `/admin/treatment-categories` | protectedIp, actorRead |
| POST `/admin/treatment-categories` | protectedIp, actorWrite |
| PUT `/admin/treatment-categories/:id` | protectedIp, actorWrite |
| GET `/admin/treatments` | protectedIp, actorRead |
| POST `/admin/treatments` | protectedIp, actorWrite |
| PUT `/admin/treatments/:id` | protectedIp, actorWrite |
| GET `/admin/treatments/:id/image` | protectedIp, actorRead |
| PUT `/admin/treatments/:id/image` | protectedIp, actorWrite, adminImageUpload |
| GET `/admin/writing` | protectedIp, actorRead |
| PATCH `/admin/writing/settings` | protectedIp, actorWrite |
| POST `/admin/writing/suggestions` | protectedIp, actorWrite, writing, writing gate 4/process and clinic daily quota |
| POST `/appointments` | booking, bookingActor, intakeAccount (valid body) |
| GET `/appointments/availability` | availability |
| POST `/auth/login` | credentialsIp, loginAccount, malformedCredentials (invalid input), credential gate 8/process |
| POST `/auth/logout` | logoutIp (unauthenticated challenge only), authenticated revocation exempt |
| GET `/auth/me` | sessionIp, sessionActor |
| POST `/auth/register` | registrationIp, registrationAccount (valid request), registrationMalformed (invalid request), intake gate 4/process |
| POST `/auth/register/complete` | registrationProofIp, registrationToken (valid request), credential gate 8/process |
| POST `/auth/register/verify` | registrationProofIp, registrationToken (valid request) |
| POST `/auth/security/forgot-password` | recoveryIp, recoveryAccount, intake gate 4/process |
| GET `/auth/security/invitations` | protectedIp, actorRead |
| POST `/auth/security/invitations/:id/code` | protectedIp, link |
| POST `/auth/security/invitations/accept` | protectedIp, link |
| POST `/auth/security/password` | protectedIp, securityActor, credential gate 8/process |
| POST `/auth/security/resend-verification` | protectedIp, securityActor |
| POST `/auth/security/reset-password` | securityTokenIp, resetToken, credential gate 8/process |
| DELETE `/auth/security/sessions` | authenticated revocation exempt |
| DELETE `/auth/security/sessions/:id` | authenticated revocation exempt |
| GET `/auth/security/settings` | protectedIp, actorRead |
| POST `/auth/security/verify-email` | protectedIp, securityVerify |
| POST `/auth/staff/activity` | protectedIp, staffActivity |
| POST `/auth/staff/codes` | protectedIp, securityActor |
| POST `/auth/staff/manage/:id` | protectedIp, securityActor |
| POST `/auth/staff/step` | protectedIp, mfaActor |
| POST `/auth/staff/verify` | mfaIp, mfaChallenge |
| POST `/callbacks` | callback, intakeAccount (valid body) |
| DELETE `/cart` | cartIp, cartWrite |
| GET `/cart` | cartIp, cartRead |
| POST `/cart/items` | cartIp, cartWrite |
| DELETE `/cart/items/:id` | cartIp, cartWrite |
| PUT `/cart/items/:id` | cartIp, cartWrite |
| GET `/checkout/guest-orders/:id` | guestLookup |
| GET `/checkout/options` | checkoutIp |
| POST `/checkout/orders` | checkoutOrder, checkoutIp |
| POST `/checkout/review` | checkoutReview, checkoutIp |
| GET `/clinic/hours` | catalog |
| POST `/contact` | contact, intakeAccount (valid body) |
| GET `/health` | health exempt |
| GET `/notifications` | protectedIp, actorRead |
| POST `/notifications/:id/read` | protectedIp, actorWrite, messageWrite |
| POST `/notifications/read-all` | protectedIp, actorWrite, messageWrite |
| GET `/orders` | protectedIp, actorRead |
| GET `/orders/:id` | protectedIp, actorRead |
| GET `/shop/categories` | catalog |
| GET `/shop/images/:imageId` | publicImages |
| GET `/shop/products` | catalog |
| GET `/shop/products/:slug` | catalog |
| POST `/sms/twilio/inbound` | signed provider webhook exempt |
| POST `/sms/twilio/status/:attemptId` | signed provider webhook exempt |
| GET `/stripe/orders/:id` | paymentRead, checkoutIp |
| POST `/stripe/orders/:id/cancel` | paymentWrite, checkoutIp |
| POST `/stripe/orders/:id/resume` | paymentWrite, checkoutIp |
| GET `/stripe/pending` | paymentRead, checkoutIp |
| POST `/stripe/sessions` | paymentWrite, checkoutIp |
| POST `/stripe/webhook` | signed provider webhook exempt |
| GET `/treatments` | catalog |
| GET `/treatments/:id/image` | publicImages |

### Exact policy constants

| Policy | Identity | Burst | Refill window | Interval |
|---|---|---:|---:|---:|
| credentialsIp | Network | 60 | 15 min | 15,000 ms |
| malformedCredentials | Network | 12 | 15 min | 75,000 ms |
| loginAccount | Normalized email, valid full request | 12 | 15 min | 75,000 ms |
| registrationIp | Network | 60 | 15 min | 15,000 ms |
| registrationProofIp | Network | 120 | 15 min | 7,500 ms |
| registrationMalformed | Network | 12 | 15 min | 75,000 ms |
| registrationAccount | Normalized email, valid full request | 5 | 15 min | 180,000 ms |
| registrationToken | Valid-shape/payload token, HMAC slot | 20 | 15 min | 45,000 ms |
| mfaIp | Network | 60 | 15 min | 15,000 ms |
| mfaChallenge | Valid-shape/payload token, HMAC slot | 20 | 15 min | 45,000 ms |
| mfaActor | Authenticated actor | 20 | 15 min | 45,000 ms |
| recoveryIp | Network | 40 | 15 min | 22,500 ms |
| recoveryAccount | Normalized email, valid full request | 8 | 15 min | 112,500 ms |
| securityTokenIp | Network | 40 | 15 min | 22,500 ms |
| resetToken | Valid-shape/payload token, HMAC slot | 20 | 15 min | 45,000 ms |
| securityActor | Authenticated actor | 8 | 15 min | 112,500 ms |
| securityVerify | Authenticated actor | 20 | 15 min | 45,000 ms |
| invitations | Authenticated actor | 8 | 15 min | 112,500 ms |
| link | Authenticated actor | 20 | 15 min | 45,000 ms |
| sessionIp | Network | 600 | 1 min | 100 ms |
| logoutIp | Network | 60 | 1 min | 1,000 ms |
| sessionActor | Authenticated actor | 180 | 1 min | 334 ms |
| contact | Network | 5 | 1 min | 12,000 ms |
| callback | Network | 8 | 1 min | 7,500 ms |
| intakeAccount | Normalized email, valid full request | 6 | 15 min | 150,000 ms |
| availability | Network | 120 | 1 min | 500 ms |
| booking | Network | 20 | 1 min | 3,000 ms |
| bookingActor | Verified booking user or network | 8 | 15 min | 112,500 ms |
| catalog | Network | 240 | 1 min | 250 ms |
| publicImages | Network | 480 | 1 min | 125 ms |
| protectedIp | Network | 900 | 1 min | 67 ms |
| actorRead | Authenticated actor | 600 | 1 min | 100 ms |
| actorWrite | Authenticated actor | 180 | 1 min | 334 ms |
| photoUpload | Authenticated actor | 24 | 1 min | 2,500 ms |
| photoDownload | Authenticated actor | 240 | 1 min | 250 ms |
| photoPublish | Authenticated actor | 60 | 1 min | 1,000 ms |
| messageWrite | Authenticated actor | 60 | 1 min | 1,000 ms |
| messageVerify | Authenticated actor | 20 | 10 min | 30,000 ms |
| voice | Authenticated actor | 12 | 1 min | 5,000 ms |
| writing | Authenticated actor | 12 | 1 min | 5,000 ms |
| smsChange | Authenticated actor | 20 | 1 min | 3,000 ms |
| smsRequest | Authenticated actor | 5 | 10 min | 120,000 ms |
| smsCheck | Authenticated actor | 20 | 10 min | 30,000 ms |
| smsAdmin | Authenticated actor | 20 | 1 min | 3,000 ms |
| cartIp | Network | 300 | 1 min | 200 ms |
| cartRead | Authenticated owner/actor or guest network | 120 | 1 min | 500 ms |
| cartWrite | Authenticated owner/actor or guest network | 120 | 1 min | 500 ms |
| checkoutIp | Network | 120 | 1 min | 500 ms |
| checkoutReview | Authenticated owner/actor or guest network | 60 | 1 min | 1,000 ms |
| checkoutOrder | Authenticated owner/actor or guest network | 15 | 1 min | 4,000 ms |
| guestLookup | Network | 60 | 1 min | 1,000 ms |
| paymentRead | Authenticated owner/actor or guest network | 60 | 1 min | 1,000 ms |
| paymentWrite | Authenticated owner/actor or guest network | 20 | 1 min | 3,000 ms |
| adminImageUpload | Authenticated actor | 24 | 1 min | 2,500 ms |
| staffActivity | Authenticated actor | 120 | 1 min | 500 ms |


## Final performance, contention and migration evidence

The benchmark compared the original approved H4 and final H5 builds on the same disposable PostgreSQL fixture across two independent API processes for each revision. It ran 360 bounded read requests with 1/4/8 concurrent clients and 160 additional paced mixed requests (four clients). Private images were real authenticated reads of a synthetic stored photograph. Nearest-rank p99 at 20 samples is the sample maximum; DB connection/lock telemetry is sampled about every 20 ms. Brief events may be missed.

| Workload | Clients | Baseline p50/p95/p99 ms | H5 p50/p95/p99 ms | Baseline/H5 requests/s | Baseline/H5 peak DB connections |
|---|---:|---:|---:|---:|---:|
| Treatments | 1 | 3.09/4.06/6.38 | 3.14/3.71/4.15 | 279.91/315.43 | 2/4 |
| Session check | 1 | 3.39/3.74/4.32 | 4.69/4.85/5.38 | 240.45/186.74 | 2/4 |
| Availability | 1 | 4.78/39.85/58.83 | 5.7/26.81/30.12 | 103.04/117.33 | 2/4 |
| Authenticated photo | 1 | 9.74/19.74/33.03 | 9.47/19.61/19.71 | 84.55/86.89 | 2/4 |
| Treatments | 4 | 3.15/6.3/18.67 | 3.39/6.23/17.47 | 928.43/962.37 | 4/8 |
| Session check | 4 | 2.95/4.31/4.62 | 4.44/5.47/5.55 | 961.37/470.41 | 4/8 |
| Availability | 4 | 6.87/9.57/11.11 | 5.92/7.45/8.19 | 471.93/479.73 | 4/8 |
| Authenticated photo | 4 | 10.64/31.01/33.57 | 10.74/12.51/12.67 | 224.4/310.62 | 5/8 |
| Treatments | 8 | 2.87/10.93/13.19 | 3.97/17.2/24.79 | 1384.86/927.7 | 9/16 |
| Session check | 8 | 7.89/13.92/20.08 | 4.69/6.45/6.59 | 461.09/908.27 | 10/16 |
| Availability | 8 | 7.5/31.7/32.75 | 8.55/11.02/11.04 | 435.24/472.94 | 10/16 |
| Authenticated photo | 8 | 13.37/18.95/22.96 | 16.88/20.79/21.46 | 302.33/305.89 | 11/16 |
| Sustained mixed | 4 | 13.26/29.63/44.73 | 14.8/35.89/41.64 | 20.42/20.38 | 11/16 |

Baseline read status totals {"200": 520}; final H5 read status totals {"200": 520}. Peak database connections 11/16, including up to 8 isolated limiter connections across two H5 processes. Sampled lock-wait peaks 0/0. Maximum event-loop delay 50.4/24.28 ms. Expected callback abuse responses are recorded separately. All read outcomes, including errors if present, are included in these totals and the supporting raw JSONL.

The earlier H4 parallel stress findings are retained for H6: two-process 24/24 and 600 successful proxied responses; extended four-process 42/48 with one worker timeout; event-loop stalls 4.526 s against the three-second database timeout. Controlled contention produced HTTP 500 after 3.018 s on photographs and notifications, both recovering after release. Original HTTP 500 attribution remains unverified. H5 main database timeouts and H4 concurrency limits were not increased.

### Migration and compatibility results

- Fresh 23-migration installation passed in the isolated suites. All 21 historical migration files and the first H5 rate-limiting migration are unchanged. The additional migration 20261218030000_email_first_registration is additive: two account-action kinds, a bounded public email intake table, retry/due timestamps and supporting indexes.
- Populated upgrade from exact H4 21-migration configuration to 23 passed. Content fingerprints matched across 55 original tables, 1 sequence and 1 stored synthetic photograph. 3 original verification, reset and invitation link digests remained valid. The new intake table has 4 indexes and prior H5 limiter key/range and expiration indexes remain present.
- Actual baseline negative signup control returned HTTP 409 for existing and 201 for unused, with a cookie only for unused. Actual new signup returned 202/202, identical body, no cookie and no new unused account. Original callback negative control admitted all 12; H5 admitted 8 and throttled 4.
- Limiter cleanup removed 11 expired rows to 0 while preserving all existing rows and photo fingerprints. Limiter table/index bytes before cleanup were 122880. Earlier H5 full-cardinality/race tests remained green; an expired table may retain physical PostgreSQL storage until vacuum/reuse.
- Old API can start on the additive schema before new actions exist but bypasses H5 and signup privacy. Once new action enum values are present, old clients may not understand them. Stop old API/email workers before switching; deploy coordinated backend, frontend and migrations only with separate approval. Prefer forward-fix or explicitly reviewed compatibility rollback, not destructive deletion of account or clinical history.

## Final regression results and protected resources

| Verification | Result |
|---|---|
| Backend/frontend TypeScript and production builds | Passed |
| All 16 existing backend regressions | 16/16 |
| H1 sanitized logging and actual synthetic uniqueness/foreign-key constraints | 3/3 |
| H2 notification approval, quarantine, retries and idempotency | 1/1 |
| H3 MFA, recovery, session security, inactivity and access matrix | 1/1 |
| H4 private storage and encrypted recovery | 4/4 |
| H4 image scheduler | 5/5 |
| Existing H4 Chrome privacy tests + H5 query retry test | 11/11 |
| New responsive registration Chrome tests | 3/3 |
| Both existing H5 rate limiter/resilience suites | 2/2 |
| New registration/recovery privacy integration suite | 1/1 |
| Signed Stripe and SMS webhook, payment and inventory regressions | Passed in isolated suites |
| Migration and negative controls, sensitive artifacts and diff | Passed |

Functional suites now use a test-only fixture client invoking the actual public email request, mock worker, token check and signup completion. Explicit legacy unverified patient fixtures preserve the original email-verification and clinical denial cases. H1 still exercises a separate genuine synthetic uniqueness constraint, rather than depending on the removed public registration error. No real external email was sent.

Main H4 read-only protected-resource verification matched its fresh baseline: original PostgreSQL volume, 21 applied migration checksums, five physical photographs, all seven references, zero missing/corrupt/orphan/unsafe/interrupted objects, OWNER enrollment and recovery fingerprints, existing application/backup keys and encrypted backups, and Daily Skincare Tracker stash. Fresh write-counter changes were zero. Main Git is clean and synchronized at the approved H4 revision, the API and DB are healthy, PRIVATE_PHOTO_WRITES remains integrity-v1, external providers remain disabled or mocked. Encrypted USB recovery storage was not accessed.

## Deployment requirements and remaining limitations

Retain the prior H5 equal RATE_LIMIT_SECRET and PostgreSQL policy state, explicit narrow TRUSTED_PROXY_CIDRS, private direct backend access, operator edge connection/deadline and payload controls, and DB connection/lock/counter/WAL/vacuum monitoring. Keep account-email secret synchronized and independently protected, never rotate or expose it during rollout of active links. The existing account-email origin remains allowlisted and the HMAC signing secret used to issue earlier VERIFY/RESET/INVITE links must remain unchanged. Signup link expiry is 30 minutes. Existing rate-limit errors and valid tokens use their independent budgets.

Keep real account email delivery disabled until separate authorized deployment/provider approval. For development, the existing loopback-only fictional .test mock command now supports register (npm run dev:account-link -- patient@example.test register) after the intake worker processes the request; verify/reset/invite remain compatible. Provider-disabled mode gives a generic acknowledgement and produces no active intake. No production delivery or provider behavior has been certified.

Residual timing, shared-network and rate-slot false throttling, queue saturation, physical storage retention, database and edge capacity, public catalogue image upload concurrency and operational emergency staff-access handling remain documented. Exact request admission is bounded locally, not a guarantee of deployment-wide availability. H4 clinical identity, photo and provider safeguards are preserved. Users completing an invitation still sign in with the verified email and accept the original invitation separately; no email-only clinical record association.

## Git status and exact changed files

The isolated worktree is /Users/macbook_pro/Desktop/vivaderma-rate-limiting, branch fix/rate-limiting, HEAD a047f9ec20decf813d668ba3d3a15248c5972f23. Final local review scope 79 files, including the original H5 changes, approved signup/recovery privacy changes, migration and updated fixture/security/browser tests. No files are staged. The main development worktree remains clean.

- Modified — backend/.env.example
- Modified — backend/prisma/schema.prisma
- Modified — backend/src/app.ts
- Modified — backend/src/controllers/auth.ts
- Modified — backend/src/index.ts
- Modified — backend/src/logging.ts
- Modified — backend/src/middleware/auth.ts
- Deleted — backend/src/middleware/contact-rate-limit.ts
- Modified — backend/src/routes/account-security.ts
- Modified — backend/src/routes/account.ts
- Modified — backend/src/routes/admin.ts
- Modified — backend/src/routes/appointments.ts
- Modified — backend/src/routes/auth.ts
- Modified — backend/src/routes/callbacks.ts
- Modified — backend/src/routes/cart.ts
- Modified — backend/src/routes/clinic-management.ts
- Modified — backend/src/routes/contact.ts
- Modified — backend/src/routes/index.ts
- Modified — backend/src/routes/orders.ts
- Modified — backend/src/routes/patient-messaging.ts
- Modified — backend/src/routes/photos.ts
- Modified — backend/src/routes/shop.ts
- Modified — backend/src/routes/sms.ts
- Modified — backend/src/routes/staff.ts
- Modified — backend/src/routes/stripe.ts
- Modified — backend/src/routes/writing.ts
- Modified — backend/src/schemas/auth.ts
- Modified — backend/src/schemas/environment.ts
- Modified — backend/src/scripts/mock-account-link.ts
- Modified — backend/src/scripts/seed-admin.ts
- Modified — backend/src/services/account-email.ts
- Modified — backend/src/services/account-security.ts
- Modified — backend/src/services/auth.ts
- Modified — backend/test/account-security.test.mjs
- Modified — backend/test/admin.test.mjs
- Modified — backend/test/auth.test.mjs
- Modified — backend/test/cart.test.mjs
- Modified — backend/test/clinical.test.mjs
- Modified — backend/test/helpers/logging-probe.mjs
- Modified — backend/test/management.test.mjs
- Modified — backend/test/messaging.test.mjs
- Modified — backend/test/orders.test.mjs
- Modified — backend/test/patients.test.mjs
- Modified — backend/test/photos.test.mjs
- Modified — backend/test/routine.test.mjs
- Modified — backend/test/secure-logging.test.mjs
- Modified — backend/test/shop.test.mjs
- Modified — backend/test/sms.test.mjs
- Modified — backend/test/stripe.test.mjs
- Modified — backend/test/voice.test.mjs
- Modified — backend/test/writing.test.mjs
- Modified — package.json
- Modified — src/App.tsx
- Modified — src/context/AuthContext.tsx
- Modified — src/hooks/useCart.ts
- Modified — src/main.tsx
- Modified — src/pages/AccountLinkPages.tsx
- Modified — src/pages/AuthPage.tsx
- Modified — src/pages/Shop.tsx
- Modified — src/pages/admin/Callbacks.tsx
- Modified — src/pages/admin/Messages.tsx
- Modified — src/pages/admin/Orders.tsx
- Modified — src/pages/admin/Overview.tsx
- Modified — src/services/api/auth.ts
- Modified — src/services/api/client.ts
- Modified — src/types/api.ts
- Modified — test/privateImages.browser.mjs
- Modified — test/privateImages.test.mjs
- Added — RATE_LIMITING.md
- Added — backend/prisma/migrations/20261218020000_shared_rate_limiting/migration.sql
- Added — backend/prisma/migrations/20261218030000_email_first_registration/migration.sql
- Added — backend/src/middleware/rate-limit.ts
- Added — backend/src/services/account-intake.ts
- Added — backend/test/helpers/rate-limit-benchmark.mjs
- Added — backend/test/helpers/registration-client.mjs
- Added — backend/test/rate-limit-resilience.test.mjs
- Added — backend/test/rate-limit.test.mjs
- Added — backend/test/registration-privacy.test.mjs
- Added — test/registration.browser.mjs

**Final decision:** the approved high-severity direct registration enumeration and pre-verification account-creation issue is resolved in tested local behavior. The approved medium-severity synchronous password-recovery timing issue has been mitigated with uniform asynchronous intake. Remaining timing/availability and production-delivery limitations are disclosed. Stop for approval before staging, committing, pushing, merging, migrating main, deploying or starting H6.
