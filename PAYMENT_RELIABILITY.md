# M5 — Focused payment reliability and financial reconciliation

Base `db3706a19ed3c21a2f2becb2f552b94326e73ae7`. Worktree branch `fix/payment-reliability`. M2 is merged. M1 remains the locally running application revision and its manual browser verification is pending. This is a local implementation and mock-provider verification record. Payment activation and production deployment require separate approval.

## Existing protections retained

The original M5 finding in `PROJECT_AUDIT.md` identified per-instance payment maintenance, sequential batches of up to 25 payments plus 25 refunds, and the need for queue age, failures, durable ownership, replay controls and separation of checkout availability from reconciliation.

- The H6 dedicated PostgreSQL session advisory lock already excludes concurrent maintenance across replicas and CLI invocations. Guard checks fence subsequent provider operations after the lock is lost. The existing lock-loss test verifies that losing the lock during session retrieval prevents the nested intent request. It also verifies that an accepted tax posting records its ID despite lock loss.
- H6 already exposes protected aggregate queue pending counts, ages, failure counts, worker heartbeats and connection metrics. The default potential connection budget remains 16 per backend instance. Existing per-pass limits and scheduling are retained.
- Existing order/cart/product row locks, unique request keys, amount checks, signed raw-body webhook verification, canonical Stripe resource retrieval, full/partial refund settlement, and authorization/step-up protections are retained. Inventory reservations associated with Stripe already bypass ordinary expiry cleanup. Canonical payment confirmation is transactional and decrements stock once. Duplicate and out-of-order event deliveries are handled through canonical provider reads and the existing state checks.
- M1 uses supported `pipeline: true` on the observed Prisma connection pool. The regression exercises failed-query isolation, rollback, timeout recovery, ambiguous COMMIT and unrelated transactions. M1 does not automatically retry financial transactions. Its checkout COMMIT negative control demonstrated that a durable order can exist after a caller receives an error, while maintenance never creates a background checkout.
- Checkout creation still requires the existing `enabled` configuration. Reconciliation, signed webhooks, existing-session recovery and refunds depend on the existing `configured` policy. Turning off new checkout through `STRIPE_PAYMENTS_ENABLED=false` leaves existing obligations eligible for reconciliation when provider credentials remain correctly configured and permitted for that account mode.

## Confirmed remaining findings and corrections

| Severity | Finding | Correction |
| --- | --- | --- |
| High | A refund request with an uncertain provider outcome could be resent automatically or duplicated through a different local request key while refundable capacity remained. The prior 23-hour replay window used provider idempotency as the only dispatch protection. | Atomically persist readiness with refund creation and claim each dispatch once. Reconcile a known refund ID or discover matching provider metadata. Keep unresolved amounts reserved. Reject another refund request for that payment until the prior refund is terminal. |
| High | An uncertain checkout's reservation could be released after the deadline when a provider scan returned no match. The local database lacked durable proof that the create request had never been dispatched. | Keep dispatched or historical unknown reservations intact until a canonical provider outcome is verified. Expire only locally provable unsent obligations or a verified expired provider session under the original intent safeguards. |
| Medium | Retried checkout requests and concurrent webhooks could send extra checkout or tax create calls, and ambiguous tax sale/reversal calls could repeat forever. Stable provider keys mitigate duplicate effects during the retention window, and Stripe Tax requires unique references. Repeated outbound calls and unresolved local IDs were observed. | One readiness event and one uniquely claimed dispatch per checkout, tax sale and tax reversal. Discover accepted checkouts read-only. Keep tax obligations pending for financial review when the ID cannot be recovered automatically. |
| Medium | The installed Stripe SDK 23.3.0 retries a closed connection once even when its retry configuration is zero. The SDK explicitly recognizes that the provider may have processed that request. | Set network retries to zero and use the SDK's supported HTTP client configuration with the existing Node transport. For non-GET/HEAD requests, a connection reset or broken pipe is reported as an unresolved write, retaining the original error as cause. This prevents the SDK's extra closed-socket retry. |
| Medium | Review visibility existed at payment level, while ambiguous refund and tax reversal work could remain indistinguishable from ordinary pending work. | Add aggregate quarantined counts for review-marked payments and unresolved refund/reversal dispatches without returning identifiers. Existing oldest age, pending totals, worker failures and protected access remain. |

No duplicate real-provider financial effect is established by these findings. The tests count actual local dispatch invocations even when a fictional provider returns the same object for a stable idempotency key. Preventing repeat dispatch also reduces dependence on the provider's idempotency retention.

## Durable dispatch and recovery

The existing `shop_payment_events` unique `(payment_id, source_key)` constraint is the dispatch ledger. There are no new migrations or dependencies. A `FINANCIAL_DISPATCH_READY` event is committed in the same transaction as the new obligation. A `FINANCIAL_DISPATCH_STARTED` event is inserted with conflict skipping and a single successful claimant before the relevant provider write. For checkout, the claim also locks the order and checks current state, reservation deadline and existing remote identity, including an observed intent. The unsent-expiry decision rechecks current payment state and remote evidence under the same order lock. The claim must return successfully before issuing a new provider request, and the existing H6 guard is checked before a worker claims or dispatches. An interruption, lost COMMIT response, provider timeout or lost response leaves the marker intact and cannot authorize a second dispatch. Stable provider idempotency keys and references remain unchanged.

For an unknown checkout, reconciliation scans the original creation window and verifies the provider session's existing ownership metadata, mode, currency, amount and payment intent. For an unknown refund it lists refunds for the original payment intent, matches the durable refund identifier, and retrieves the canonical remote object through the existing validation and settlement path. Multiple matching remote objects are a review condition. Discovery is limited to 500 returned candidates, and exceeding that limit fails the reconciliation pass without authorizing a financial write or release. An empty or failed lookup after an ambiguous request is insufficient to release stock or resend funds.

The tax transaction API exposes retrieval by transaction ID but no listing/search endpoint for tax transactions by local reference. Tax sale and reversal dispatches with no saved provider ID remain pending for financial review. A missing sale ID also defers a dependent reversal, while the known refund settlement remains authoritative. A short 60-second marker-age threshold allows concurrent callers to finish before an unresolved dispatch is flagged. Dispatch remains single-use. If a remotely accepted tax write returns an ID, its existing guarded persistence path remains intact. An accepted checkout/refund can subsequently be recovered through the appropriate read path or signed webhook.

Historical obligations lacking M5 readiness events are conservatively treated as potentially dispatched. No automatic replay is authorized for them. Existing known remote IDs continue normal reconciliation. Review flags may require explicit operator attention even after later remote recovery. The review event remains recorded as financial history. Financial review must compare the provider account, live/test mode, original key and reference, amount, currency, settlement/reporting history, refund status and inventory state before authorizing any separate recovery action.

## Operational and production gates

- Validate Stripe test-mode requests, webhook signing and endpoint configuration (correct API version and account, TLS, raw body, event set, retries, duplicate/out-of-order delivery), declines, delayed payments, full/partial refunds and inventory behavior. Verify ambiguous connection errors, provider acceptance versus timeout, and idempotency keys using the real sandbox before authorizing live payments. Stripe v1 idempotency keys can be removed after 24 hours. The mock acceptance tests cannot establish actual provider guarantees. Refer to [Stripe idempotency](https://docs.stripe.com/api/idempotent_requests) and [Stripe webhooks](https://docs.stripe.com/webhooks).
- Verify canonical discovery, pagination, matching and any delayed visibility in the account. Confirm procedures for unavailable or incomplete results, conflicting remote IDs and review of affected orders. [Checkout Session listing](https://docs.stripe.com/api/checkout/sessions/list) and [refund listing](https://docs.stripe.com/api/refunds/list).
- Finance must validate tax registration, pickup/shipping jurisdiction, product and shipping tax treatment, settlement exports, partial/full tax reversals, canceled/failed refunds, disputes, and tax sale/reversal lookup by unique reference through authorized reports. The Tax API requires unique references. Its documented endpoints allow lookup by ID. [Tax transactions](https://docs.stripe.com/api/tax/transactions), [sale creation](https://docs.stripe.com/api/tax/transactions/create_from_calculation), [reversal creation](https://docs.stripe.com/api/tax/transactions/create_reversal).
- During outages, pause new checkout independently while maintaining an available authenticated reconciliation worker where safe. Pending refunds and reservations may remain held when provider evidence is unavailable. An audited, approved operator procedure for resolving ambiguous unsent/accepted outcomes and recording supported recovery evidence is a launch requirement. Never generate replacement financial actions simply because a timeout, absence, or failed response occurred.
- Monitor protected queue counts, oldest age, overdue, failed and quarantined counts plus worker heartbeat and lock loss. H6's proposed backlog thresholds and capacity remain provisional. Exercise downtime/backlog drain and the new scan limit with representative provider/account volumes, rate limits, network latency, and PostgreSQL capacity. The observed local tests do not establish production throughput or recovery times.
- The release requires stopping all old application writers before starting M5 and inventorying pending legacy obligations. Mixed-version workers can bypass the new dispatch markers. Rollback must keep financial writes paused until any newly marked obligations are reviewed, since the prior application could resend a marked request. Preserve the database and event ledger across deployment and recovery.

The main database, original volume, historical migrations, protected storage and backups remain subject to the preservation check at the end of this local task. All real external providers remain disabled. No live Stripe events, real payments, refunds, changes to the main database, provider keys, or encrypted USB recovery storage are involved.

## Reproduction and verification record

The original revision was tested in scratch copies of the compiled baseline using the new assertions and fictional provider objects. Each targeted negative control reached the intended assertion after allowing the earlier control scenarios to complete.

| Negative control | Original behavior | Corrected behavior |
| --- | --- | --- |
| Checkout accepted, response lost | Two create calls for the same operation. | One create, original session found through provider listing. |
| Refund accepted, response lost and restart | Two create calls for one refund request. | One create, canonical remote refund recovered after restart and concurrent maintenance. |
| Additional distinct refund key while first request pending | HTTP 202, two mock provider refund objects. | HTTP 409, prior pending request retains its reserved amount. |
| Tax sale and tax reversal accepted, responses lost | Each sent an additional create call on subsequent processing. | No second create. Local settlement stays authoritative and unresolved tax ID is visible in review. |
| SDK closed connection after a local mock accepted a write, configured retries zero | Two HTTP POSTs on the actual installed SDK. | One HTTP POST using the configured transport. |
| Checkout create timeout followed by a quiet provider lookup after expiry | Order transitioned to `EXPIRED`. | `PENDING_PAYMENT`, stock hold retained. A confirmed unsent checkout can still expire normally. |
| Worker killed after mock provider acceptance, response withheld and result temporarily absent from listing | `EXPIRED` despite the accepted remote operation. | Durable started event remains. Reservation stays held, delayed canonical success records one paid order, one stock decrement and one tax posting, with zero redispatches. |

The final tracked Stripe integration test also covers successful and declined attempts, invalid signed-webhook rejection, duplicate and out-of-order delivery, concurrent refunds and reconciliation, full and partial refunds, unauthorized order/refund access, payment and inventory consistency, old unmarked obligations, observed intent protection, timeout before acceptance, and protected queue age/review counts. The test uses only fictional accounts and mocks with external SDK transport disabled except for the controlled local HTTP socket.

A separate disposable PostgreSQL wire proxy withheld an actual order-creation COMMIT response and an actual dispatch-claim COMMIT response. The first case left one durable order and zero provider creates. The second left one durable started marker and zero provider creates despite two maintenance cycles and an explicit retry. Independent connections verified those durable outcomes. The separate process-kill control used only its own child process and disposable database. Both probes used newly assigned loopback database ports, verified the disposable database name before writes and blocked external provider transport.

Initial full execution passed 16/17 functional suites. The voice suite explicitly failed its unchanged FFmpeg availability assertion, reporting `ETIMEDOUT` on FFmpeg and successful FFprobe. The isolated repeat of the complete suite and the seeded three-worker concurrent suite both passed 17/17. The historical M2 uncertainty remains. The observed timeout is additional local evidence of this prerequisite's intermittent behavior, with no timeout increase, assertion relaxation or skipped suite. After the final observed-remote-evidence guard, both full suites again passed 17/17 with seed `20261219` for the concurrent run. Frontend/backend TypeScript and production builds passed on the final source. The M1 driver suite passed both transaction-integrity tests in each full run.

| Final regression | Result |
| --- | --- |
| H1 secure logging | 3/3 |
| H2 callback security | 1/1 |
| H3 staff security | 1/1 |
| H4 private storage and authenticated recovery | 4/4 |
| H5 shared limiter, resilience and registration privacy | 3/3 |
| H4 image scheduler | 5/5 |
| Chrome gallery privacy, session invalidation and registration | 14/14 |
| H6 operational failure, protected monitoring, graceful drain and financial coordination | 3/3 |
| M1 PostgreSQL driver and transaction integrity | 2/2 within each functional run |
| Isolated PostgreSQL lost-COMMIT and actual worker-interruption probes | Passed on the final source |
| Frontend/backend TypeScript and production builds | 4/4 |

H6's tested controlled photo-reference-unavailable response and lock-loss behavior remain intact. The earlier uncontrolled H4 capacity incident remains unattributed. All M5 disposable test database containers were removed after use.

## Protected-resource and Git status

The pre/post read-only comparison verified the original running M1 backend and frontend process identities and healthy liveness/readiness. All 58 main table fingerprints and the single sequence fingerprint matched, with zero PostgreSQL table-write counter deltas and no statistics reset. The original PostgreSQL volume, all 23 applied migration checksums, five physical photographs and seven database references, accounts, clinical and financial records, OWNER enrollment/MFA and recovery state, encryption keys, previous protected backups and Daily Skincare Tracker stash matched the baseline. The main configuration fingerprint matched, including `PRIVATE_PHOTO_WRITES=integrity-v1` and real-provider-disabled settings. Encrypted USB storage was untouched. M1 manual verification remains pending.

Eight reviewed files comprise M5, with zero dependency upgrades and zero database migrations:

- `backend/src/config/stripe.ts`
- `backend/src/operations/queues.ts`
- `backend/src/services/financial-dispatch.ts`
- `backend/src/services/orders.ts`
- `backend/src/services/stripe-payments.ts`
- `backend/src/services/stripe-refunds.ts`
- `backend/test/stripe.test.mjs`
- `PAYMENT_RELIABILITY.md`

The feature branch remains at the expected dev base with six modified tracked files and two new untracked files. Nothing is staged. The main local dev worktree is clean and its HEAD and local `origin/dev` reference match the expected baseline. The diff whitespace checks passed. No commit, push, merge or deployment took place.

## Final approval review and release strategy

Release 1 is the public Viva Derma website. Before public deployment, explicitly approve the public routes, confirm the clinical functionality permitted for Release 1 and disable all other clinical functionality at the server and public routing boundary. Keep every real financial provider disabled and verify that live checkout and payment submission are unavailable. The local M5 deployment retains the approved local application configuration and protected data. Public deployment and its exposure review require separate approval.

Real Stripe onboarding is a subsequent release requirement after the public website is available. Sandbox validation, controlled test accounts and webhooks, financial operations and tax validation, reconciliation drills and explicit live activation approval are separate gates. No live Stripe credentials or payment operations are required for Release 1. Claude integration, additional shop features and visual redesign are outside Release 1.

### Operator procedure for unresolved operations

1. Treat a review flag, failed reconciliation, rising oldest-pending age or lost worker heartbeat as an incident. Restrict the incident record and provider identifiers to authorized financial operators. Set `STRIPE_PAYMENTS_ENABLED=false` to pause new checkout. With already-authorized provider configuration still available, existing checkout retrieval, signed webhooks and reconciliation continue. That flag pauses new checkout creation and existing checkout session creation, while already-durable refund and tax obligations can still settle. Keep new administrator refund submissions paused by operator procedure during the incident. For Release 1, all real provider configuration remains disabled.
2. Check protected monitoring for queue counts, oldest age, quarantined counts, worker failures and coordination state. Verify database and private-storage readiness. Preserve the order, payment, refund, event history, reservation and provider evidence. Identify the original provider account and mode, operation key, remote IDs and amounts. Keep stock reserved and the refund obligation unresolved if provider reads are unavailable or incomplete.
3. When provider reads become available, allow the existing reconciliation mechanism or a signed provider webhook to recover a matching canonical checkout or refund. Confirm final payment/refund status, currency, amount, ownership, inventory and tax obligation. Verify any conflicting or duplicate objects with the financial owner and provider. Keep financial effects paused for the affected obligation while evidence is ambiguous.
4. For a tax sale/reversal with an unknown remote ID or a truly absent or conflicting provider object, escalate to finance and provider support. Match the original unique reference, provider report/export, request and settlement history. Obtain separately authorized, audited recovery approval before any corrective financial action or local data repair. Preserve all dispatch and review events, original idempotency keys, provider identifiers and records. A missing lookup result or expired idempotency window never authorizes another dispatch.
5. Confirm the reconciled result and stock state against the original obligation, approved evidence, and protected queue indicators. Close the incident only after the financial owner verifies the outcome and authorizes resumption. The implementation does not supply an automatic remediation path for an outcome whose evidence remains unavailable. Exercise the operator procedure in Stripe sandbox before live activation.

Final approval review repeated the Stripe, M1 driver and order functional suites (3/3), the actual lost-COMMIT control and the test-owned worker interruption control. The enhanced test verified accepted refund discovery after a temporary provider read outage with new checkout disabled. It also verified that a new checkout returns HTTP 503 and creates no provider session while the maintenance worker settles the existing payment and tax obligation. The changes to the final candidate were confined to that regression and this operational/release documentation. The pre-commit read-only comparison found only ordinary rate-limiter bucket activity since the prior M5 verification. Protected clinical, financial, authentication and storage resources remained consistent.
