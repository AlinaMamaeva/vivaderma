# Viva Derma Release 10 | Provider onboarding

Prepared locally on December 23, 2026. Alina confirmed manual acceptance of the Release 8 and 9 simulations. The summary below records provider-specific acceptance. The onboarding steps are reference instructions, not authorization to activate services. Prices below are reference US list prices. Confirm actual entitlements, limits, fees and taxes before approving spend.

## Release 10 integration summary

**Accepted for synthetic and sandbox use. Production remains on hold.** The five results below reconcile the original test reports with the recipient’s confirmations. Counts refer to functional checks or messages, not billable requests. No tests were repeated for closeout.

| Integration | Accepted result | Evidence |
| --- | --- | --- |
| Stripe and Stripe Tax | 12/12 sandbox checks | Guest shipping, authenticated pickup, successful card payment, decline and retry, expiry, signed webhooks, invalid signature rejection, duplicate handling, inventory reservation and release, refunds, reconciliation and tax reversals. |
| Claude Haiku 5.5 | 10/10 functional checks | Grammar, clarity, shortening, professional and friendly tone, both English/Russian translation directions, message drafting, Clinical Scribe and instruction preservation. |
| OpenAI transcription | 13/13 functional checks | Authentication, model access, English, Russian, automatic detection, skincare terminology, numbers/dates/percentages, measurements, editable preview, explicit confirmation, cancellation and cleanup, usage limits and unauthorized access denial. |
| Resend | 4/4 received | Verification, recovery, invitation and appointment notice delivered to one approved inbox. Links were inactive. |
| Twilio Limited Trial | 2/2 received | One appointment reminder and one order confirmation using preset templates. See trial boundaries below. |

### Reconciliation notes

- Stripe recorded 12 unique webhook events, three successful refunds and three tax reversals. Shipping and pickup totals of $26.13 and $10.89 were fully refunded. No outstanding reservations or payments requiring review remained. The sandbox used a fictional tax registration.
- Claude handled 11 successful requests across the ten checks. The synthetic instruction retained its quantity, frequency, duration, warning and date. Explicit clinician review remains mandatory.
- OpenAI handled three synthetic recordings totaling 28 seconds. The restricted key could transcribe and could not read model metadata. Other endpoint permissions were not independently tested. OpenAI is reserved for transcription.
- Evidence comes from the original Stripe sandbox, Claude functional and OpenAI transcription reports in the Release 10 project conversation and the Resend and Twilio delivery results with recipient confirmation. Raw provider logs and credentials are excluded.

### Production launch gates in order

1. Approve the exact production scope, privacy obligations, applicable agreements, retention settings, recording consent and clinical review rules before permitting real data.
2. Complete live merchant and tax onboarding, shipping and pickup rules, customer policies, sender approvals, SMS registration and explicit consent for the channels being launched. Approve costs.
3. Review and merge the release through the normal process. Prepare a production-capable deployment for the approved scope. The current staff-only portal excludes these routes and the Claude adapter explicitly requires isolated test mode. Keep the public site and provider switches unchanged until authorized.
4. Prepare separate production secrets, HTTPS origins, signed callbacks, least-privilege access, spending limits, alerts and rollback. Verify backup recovery and rehearse the appointment notice migration in staging before applying it.
5. Validate production-specific paths in staging, including email links, suppression, SMS consent and opt-out, signed callbacks, payment reconciliation and access isolation. Obtain explicit go-live approval before enabling each provider. Monitor the first transactions and stop on unexpected usage or delivery.

## Reference procedure for isolated connections

1. Angura owns the clinic organizations, billing and recovery methods. Use MFA, separate individual administrator invitations and a secure vault. Give Alina only the developer permissions needed for each test project. No shared passwords.
2. Alina creates a separate loopback-only integration instance with a fresh disposable database, isolated file storage and unrelated signing keys. Apply migrations there, including the new APPOINTMENT_NOTICE enum. Use only fictional fixtures. Keep the existing preview on its current branch, mocks, MFA and database. Never load these profiles there or reuse a production dump. The external adapters require full application mode, so keep the instance private and expose only individual signed webhook paths if needed.
3. Enter one credential group at a time in a private Terminal from this worktree. Run `python3 -I backend/scripts/provider-entry.py stripe`, replacing stripe with claude, voice, resend or twilio as needed. It prompts without echo and creates a new inactive 0600 file in a 0700 directory under the home folder. No automatic activation. Keep on encrypted storage outside sync and Git. Use a secret manager for longer-term storage. Never paste values into chat, tickets, client bundles, logs, command arguments or screenshots. Import a selected file only into the isolated backend process via Node's --env-file option. Remove test credentials after revocation.
4. Angura approves maximum test spend per paid provider before Alina enables any billable API. Default authorized spend is $0. Use provider spend limits where available, no automatic credit reload, low alerts and a local stop threshold. Application limits count attempts, not dollars. Verify one provider at a time. Never turn on patient-data approvals to run a synthetic test. Test nonclinical writing first. Any data-approval switch needs a documented authorization for that specific isolated environment.
5. Before real data, determine the clinic's covered-entity status, applicable privacy and consent rules with counsel, processors, data categories, geographic processing, retention, deletion and breach procedures. Obtain applicable signed BAAs, DPAs and written confirmation of exact endpoint/model coverage. An account, general security certification or content filter alone cannot establish suitability. Treat appointment metadata, recipient identity, audio and derived text as sensitive. Do not use real patients during this phase.

## 1 | Stripe and Stripe Tax

- Angura opens or selects a clinic-owned [sandbox](https://docs.stripe.com/testing). Live onboarding later requires verified legal identity, representative/owners, address, tax details, bank and fulfillment information. With the tax adviser confirm registration locations, product codes, pickup origin, shipping taxation and refund rules. No live registration or purchase now.
- Alina stores only the sandbox secret and endpoint-specific signing secret. Set STRIPE_TEST_ONLY=true and STRIPE_LIVE_PAYMENTS_ENABLED=false. Configure STRIPE_FRONTEND_URL to the exact CORS origin, an approved STRIPE_PRODUCT_TAX_CODE, STRIPE_TAX_ENABLED and STRIPE_PAYMENTS_ENABLED for the sandbox alone. Use existing admin delivery settings with fictional addresses. Do not use simulated tax or a live key.
- Forward [signed events](https://docs.stripe.com/webhooks) to POST /api/stripe/webhook. Use the CLI listener secret for local forwarding. Subscribe to checkout.session.completed, checkout.session.expired, checkout.session.async_payment_succeeded, checkout.session.async_payment_failed, payment_intent.succeeded, payment_intent.payment_failed, refund.created, refund.updated and refund.failed. Preserve raw bodies. Check failed signatures, duplicate and delayed delivery.
- Verify guest and signed-in checkout, shipping thresholds, pickup, out-of-area rejection, decline, cancel, expiry, reservation release and success. Compare order snapshots, [Tax calculations and posted sales](https://docs.stripe.com/tax/standalone-tax-api), partial/full reversals and refunds against sandbox records. Run payment maintenance and inspect unresolved dispatches before retrying. Never fulfill from the return URL.
- [Standard domestic cards](https://stripe.com/pricing) 2.9% + $0.30 per success. [Custom Tax API](https://stripe.com/tax/pricing) $0.50 per applicable transaction including ten calculations, then $0.05 per additional calculation. [Retention](https://stripe.com/privacy) depends on financial/legal obligations. No BAA coverage established. Keep clinical information out of receipts, descriptions, metadata and logs.

## 2 | Anthropic Claude

1. Angura controls billing and MFA for the clinic organization. Create a dedicated [workspace](https://platform.claude.com/settings/workspaces) named Viva Derma Synthetic. Invite Alina with the minimum workspace developer role needed. Do not reuse a personal or default workspace.
2. Review [billing](https://platform.claude.com/spending/billing). Keep auto-reload off. New spending requires separate owner approval. Set the dedicated workspace monthly limit to the lowest approved value and configure alerts before use. [Billing guide](https://support.claude.com/en/articles/8977456-how-do-i-pay-for-my-claude-api-usage) and [workspace controls](https://support.claude.com/en/articles/9796807-create-and-manage-workspaces-in-the-claude-console).
3. Select the workspace under [API keys](https://platform.claude.com/settings/keys) and create a standard API key. Run `python3 -I backend/scripts/provider-entry.py claude` from the Release 10 worktree. Paste privately and clear the clipboard. This stores an inactive file only.
4. The external adapter requires NODE_ENV=test, 127.0.0.1 binding, loopback CORS and a disposable functional_release10 database on 127.0.0.1 with a nonstandard port. Never restore patient data there. After separate approval use WRITING_PROVIDER=claude, WRITING_EXTERNAL_APPROVED, CLAUDE_DATA_APPROVED and WRITING_NONCLINICAL_ENABLED only in this isolated instance. Start with WRITING_DAILY_LIMIT=3 and short samples. Keep WRITING_PATIENT_DATA_APPROVED and WRITING_CLINICAL_ENABLED off. Test message flows offline. No patient authorization is implied by a test budget.
5. Verify grammar, clarity, shortening, tone and English/Russian translation. The message composer also supports Draft Message from supplied points only. Never apply a draft that introduces facts. Explicit review, application and sending are independent. Clinical translations may be refused when protected warnings or dates cannot be preserved.

- Angura approves a separate Claude Console workspace, billing cap and appropriate data terms. Alina restricts ANTHROPIC_API_KEY to that workspace. CLAUDE_SCRIBE_ENABLED and CLAUDE_DATA_APPROVED both default off. Use only after explicit scope approval. Requests share the daily writing allowance.
- Test OWNER-only classification using one fictional line per field in visit or plan. [Structured output](https://platform.claude.com/docs/en/build-with-claude/structured-outputs) selects labels only. The browser preserves each source line. Reject ambiguity, incorrect assignment, altered facts or an unavailable field. Verify scope changes, manual correction and separate review before saving. Private notes, routines and message parsing stay local in Scribe. Free text filters cannot guarantee de-identification.
- [Haiku 5.5](https://platform.claude.com/docs/en/about-claude/pricing) $0.10 input and $0.50 output per million tokens for standard prompts up to 100,000 tokens. Thinking is disabled for these short structured tasks. Check [API retention and HIPAA readiness](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention) including schema caching and [standard deletion exceptions](https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data). Standard inputs/outputs generally deleted within 30 days. Require signed BAA where applicable, eligible organization settings and explicit model/feature coverage. Zero retention and BAA coverage are distinct.

## 3 | OpenAI transcription only

- Keep OpenAI production credentials disabled. Only OPENAI_API_KEY and OPENAI_PROJECT_ID for speech transcription are relevant. There is no writing fallback.
- For approved fictional recordings use VOICE_PROVIDER=openai, VOICE_EXTERNAL_APPROVED, VOICE_DATA_APPROVED, VOICE_DAILY_LIMIT=2 and VOICE_MAX_SECONDS=15 with local FFmpeg and FFprobe. Check wrong conversation, interrupted capture, edited preview, explicit insertion and cleanup. Before any actual recording establish appropriate consent.
- Review [transcription pricing](https://developers.openai.com/api/docs/models/gpt-transcribe), [data controls](https://developers.openai.com/api/docs/guides/your-data) and [BAA eligibility](https://help.openai.com/en/articles/20001069-hipaa-eligible-products-and-functionality) before approval.

## 4 | Resend

### Synthetic delivery accepted — production sending disabled

The recipient confirmed receipt of all four synthetic messages from `noreply@mail.vivadermaclinic.com` in the approved test mailbox. Resend returned HTTP 200 and a message ID for each verification, password recovery, patient invitation and appointment notification email. The isolated account-security and Release 10 suites also passed with simulated delivery.

The live sends used the application templates and Resend adapter with intentionally inactive links. They verified delivery to one mailbox. They did not exercise production links, production workers or real patient workflows.

Keep production account, appointment and callback email delivery disabled until separate explicit approval. Before activation, complete the privacy review, validate the intended HTTPS origin and link handling, and check bounce and suppression handling. Do not load the test profile into production.

### Deployment prerequisites

- Angura approves a sender and domain. Alina prepares SPF/DKIM and DMARC review without changing DNS. Use a [sending-only domain key](https://resend.com/docs/dashboard/api-keys/permissions) as ACCOUNT_RESEND_API_KEY. Generate a separate 32-byte ACCOUNT_EMAIL_SECRET encoded in hex inside the backend secret store. Keep it stable. Set ACCOUNT_EMAIL_FROM and ACCOUNT_EMAIL_ORIGIN to an approved sender and HTTPS origin respectively. The origin must exactly match a CORS entry. Disable link rewriting, tracking and sensitive logging.
- Set ACCOUNT_EMAIL_PROVIDER=resend, ACCOUNT_EMAIL_APPROVED and RESEND_DAILY_LIMIT=5 only for controlled test deliveries. Use Resend test recipients. Check verification, reset, invitation, expired and replayed links. APPOINTMENT_EMAIL_APPROVED separately permits generic notices for confirmation, cancellation and rescheduling. Verify email changes and unlinking suppress stale jobs. Check retry, bounce and suppression records. Keep callback approvals off.
- [Free](https://resend.com/pricing?product=transactional) 3,000 per month and 100 per day. Pro $20/month for 50,000, no upgrade authorized. [Data and log retention](https://resend.com/security/gdpr) 30 days on Free, Pro and Scale. BAA eligibility unconfirmed. Block sensitive mail pending written resolution, including whether receipt alone reveals care.

## 5 | Twilio

### Limited Trial delivery accepted

Twilio marked the appointment reminder and order confirmation delivered, one segment each. The approved recipient independently confirmed both messages. Two earlier requests without the assigned sender were rejected with error 572003 and created no messages. Explicitly pairing the assigned trial sender with the verified recipient resolved the error. Pricing was unreported at the last check.

The isolated SMS suite passed with fictional data, including appointment changes, reminders, paid-order notifications, consent, signed callbacks, STOP suppression and explicit re-opt-in after START. The trial sends used preset templates directly. They did not verify custom Viva Derma content, live STOP/START, Twilio Verify or the production worker. No account upgrade or number purchase was made.

### Deployment prerequisites

- Angura approves a dedicated subaccount, business registration, messaging purpose, sample text, explicit opt-in evidence, frequency, fees, HELP/STOP wording and privacy terms. Confirm US [A2P registration](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc) and all number and campaign fees before buying anything.
- Alina prepares SMS_TWILIO_ACCOUNT_SID, SMS_TWILIO_AUTH_TOKEN, SMS_TWILIO_MESSAGING_SERVICE_SID and SMS_TWILIO_VERIFY_SERVICE_SID. Use HTTPS SMS_WEBSITE_URL and SMS_WEBHOOK_BASE_URL, signed POST /api/sms/twilio/inbound and per-attempt /api/sms/twilio/status/{attempt}. Verify the external URL signature through the proxy. Only enable SMS_PROVIDER=twilio, SMS_ENABLED, SMS_EXTERNAL_APPROVED and SMS_WORKER_ENABLED with approval and TWILIO_DAILY_LIMIT=3.
- Start with simulated callbacks. Test credentials do not prove Verify, carrier or inbound delivery. Use an authorized test handset only after separate spend and consent approval. Verify categories, language, quiet hours, cancellation, reminder timing, STOP and re-opt-in. No clinical content.
- [US long-code SMS](https://www.twilio.com/en-us/sms/pricing/us) starts at $0.0083/segment each direction plus carrier, number and registration fees. [Verify](https://www.twilio.com/en-us/verify/pricing) $0.05/success plus channel fees. [Default records](https://help.twilio.com/articles/223181008-Twilio-SMS-message-and-traffic-storage) can persist for 400 days. Confirm actual discard/obfuscation and backup treatment. [HIPAA](https://www.twilio.com/en-us/hipaa) requires Security or Enterprise Edition and a BAA for eligible services. Confirm Messaging and Verify separately and request a quote. No plan changes authorized.

## Monitoring and stop conditions

Alina checks daily UTC writing_usage counters by scope, queue age, provider failures, missed callbacks, reconciliation exceptions and provider invoices. Voice, Resend and Twilio default to zero attempts. Limits include failed attempts and Verify checks. They do not bound SMS segmentation, inbound charges, independent callback workers, Stripe fees or vendor-side storage. Use vendor controls and reconcile daily. Alert on first unexpected charge, quota exhaustion, authentication failure or stale queue using codes and counts only. Never log payloads or access links.

On an anomaly disable the affected initiation flag and pause dispatch. Preserve webhooks needed for reconciliation, resolve ambiguous sends or charges using original idempotency keys, and review pending jobs before resuming. Never replay a whole queue. Require a separate release decision before any hosted activation.
