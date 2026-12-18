# Admin access security

## H3 and the trust boundary

At ff4c720 a password and the ADMIN role unlocked both clinical and financial work for an eight-hour session. Change history and read receipts left gaps in read auditing. This change retains PATIENT and ADMIN but requires a separately assigned, active StaffAccess record and completed MFA for every staff session. No historical administrator inherits a role. Registration remains patient-only. There is no public staff creation or promotion API.

## Keys and authentication

Provision ADMIN_MFA_KEY as an independently generated 32-byte random value encoded as 64 hexadecimal characters. A missing, malformed or JWT-equivalent key blocks staff authentication. Use a separate secret manager entry, access policy and versioned encrypted backup. Restrict access to the API and authorized operator process. Never put the key in Vite variables, logs, tickets, examples, source control or database exports. Rehearse recovery with both the database backup and its matching key. There is no online rotation tool. Before rotating, take authentication offline, revoke sessions and pending grants, re-encrypt both secret columns with a reviewed migration or plan supervised re-enrollment, verify decryption and then retire the old key. Blind key replacement locks staff out.

The password route returns HTTP 202 for assigned staff. A password alone never issues an administrative session. An unenrolled account requires the separate operator grant. Its purpose- and user-bound HMAC-SHA-256 digest is stored and consumed under a user lock. Enrollment creates a unique 160-bit OTPAuth secret and locally generated QR code with a manual alternative. AES-256-GCM uses a random 96-bit nonce, a 128-bit tag and the user UUID as associated data. Ordinary account responses omit the encrypted and pending secrets. Protect the enrollment screen from screenshots, session replay and monitoring capture.

A random 256-bit challenge is carried by a separate HttpOnly cookie with the existing secure and SameSite settings. The server stores its digest, account version, three-minute deadline and flow state. A pending secret requires TOTP enrollment. An enrolled secret permits TOTP or one unused recovery code. The most recent challenge replaces previous ones. A PostgreSQL user lock serializes validation, time-step advancement, code consumption, session creation and audit. Only the current or immediately preceding 30-second step of a standard six-digit SHA-1 TOTP is accepted. A step can succeed only once across sign-in and elevation. Wait for the next code after using one. Five failed verifications lock the account's MFA verification for 15 minutes and clear the pending challenge. IP limits supplement the persistent account limit. Keep clocks synchronized and enforce distributed rate limits at the trusted edge.

## Initial enrollment

1. Verify the named individual, their existing ADMIN UUID and the approved duty assignment out of band. Require a second reviewer for initial owner designation and recovery. Record authorization in a restricted change system without secrets. No user is created by this migration.
2. Install with npm ci and build the backend. In an interactive terminal on a locked-down operator host run the following with an approved UUID and a new path on private temporary storage.

   ```sh
   node backend/dist/scripts/authorize-staff.js "$ADMIN_UUID" "$PRIVATE_GRANT_PATH"
   ```

3. Only the first explicitly nominated unassigned administrator can become the initial OWNER. After any staff assignment exists, another administrator needs an enrolled owner's assignment before the operator can issue a grant. The command writes a new mode-0600 file and never prints its contents. Protect the containing directory. Transfer the authorization privately to the verified person, never via ordinary email or SMS. Remove the file immediately after handoff. The grant expires after ten minutes and is consumed when setup begins. If setup is interrupted, authorize a fresh grant.
4. At /login enter the account password, operator authorization, then scan locally or type the setup key. Confirm a current code. Save all eight single-use recovery codes in a private offline vault. Verify the expected navigation and sign out. Test a new login and review the audit. Establish a second individually approved owner before relying on remote recovery.

## Recovery and access changes

Each recovery code contains 128 random bits. Only digests are stored. Recovery sign-in still requires the password and a live challenge, atomically consumes one code and revokes other sessions. Regeneration from /admin/security requires fresh TOTP and replaces every previous code. Existing sessions other than the current session are removed. If the response is lost, repeat strong verification to replace the set. A recovery login alone cannot authorize a refund, staff change or code replacement.

For a lost authenticator, a different enrolled OWNER can authorize a reset with fresh TOTP. After reset the operator must still authorize enrollment. Alternatively, an independently authorized operator can use the following command with the verified person's unused recovery code in a separate private file. Keep both files off persistent storage and remove them immediately. The CLI requires interactive access. It does not verify the external reviewer's identity. Enforce named operator authentication, dual approval, restricted filesystem permissions and recording of the operator identity outside the application.

```sh
node backend/dist/scripts/authorize-staff.js "$ADMIN_UUID" "$PRIVATE_GRANT_PATH" "$PRIVATE_RECOVERY_CODE_PATH"
```

This consumes the recovery set, clears the old factor, revokes sessions and requires a new password-authenticated enrollment. It does not change the assigned role. The operator cannot reset an enrolled account without a recovery code. If the last owner loses both factors and all recovery codes, access remains locked. Escalate to the approved incident recovery process. There is no emergency password-only route. Password reset does not reset MFA or issue a session. Password changes and global sign-out advance the account version and revoke sessions.

Staff changes are deliberately API-only. Using a trusted same-origin administrative client, POST a fresh code and scope to /api/auth/staff/step, then POST to /api/auth/staff/manage/:id with either kind staff, role and boolean active, or kind reset. Only existing ADMIN identifiers are accepted. No self-change is allowed. A database advisory lock serializes changes, and the actor must still be an active owner under lock. This preserves at least that owner. Role and activation changes clear grants and challenges, increment sessionVersion and revoke sessions. Do not edit staff rows directly. For a compromised account disable it first, revoke external access, investigate audit activity and reset its factor before reactivation.

## Sessions and step-up

The JWT identifies a database session. Staff tokens use a separate audience. The API verifies the encrypted factor on session validation and before recovery consumption. A well-formed but incorrect key cannot be distinguished during first setup without a trusted reference. Check key identity before deployment. Each authenticated request reloads active staff membership and account version. The browser uses a new session cookie after MFA, never localStorage for challenges or secrets. Staff expire after 15 minutes idle or eight hours absolute. The existing patient session lifetime remains unchanged. Visible trusted pointer and keyboard events send an origin-checked activity POST at most every 30 seconds. Reading, passive polling, notification refreshes and /auth/me do not refresh the idle deadline. The client checks for expiry every 30 seconds. A stolen session could simulate activity until the absolute deadline. This is an inactivity control, not evidence of physical presence.

Step-up uses a fresh TOTP on the current session for one permission for up to five minutes. A different scope replaces it. Codes, reset and staff changes consume the authorization. Refunds retain existing payment validation, confirmations and idempotency. No new export was added. No medical export endpoint was found.

| Method and path under /api | Required authorization |
|---|---|
| POST /auth/register | Public patient registration only |
| POST /auth/login | Password, then staff challenge where applicable |
| POST /auth/logout, GET /auth/me | Cookie logout or current session respectively |
| POST /auth/staff/verify | Trusted origin and pending challenge, factor or eligible recovery code |
| POST /auth/staff/activity | Active MFA session |
| POST /auth/staff/step | Active MFA session, authorized scope and fresh TOTP |
| POST /auth/staff/codes | Staff with codes step-up |
| POST /auth/staff/manage/:id | Other ADMIN only, OWNER with staff or reset step-up |
| POST /auth/security/forgot-password and /reset-password | Existing public recovery and reset token rules, no staff session |
| GET /auth/security/settings, POST /auth/security/resend-verification and /verify-email | Own authenticated account and matching private identity |
| POST /auth/security/password | Own identity and password, staff also require password step-up |
| DELETE /auth/security/sessions and /sessions/:id | Own authenticated sessions and matching private identity |
| /auth/security/invitations and /account/* | Patient-only access unchanged |

## Permission legend

The gate in backend/src/middleware/staff.ts matches method and path, treats HEAD as GET and denies unlisted routes. The list below covers the 95 existing admin and shared notification routes. Patient notifications retain their own account boundary. Route handlers still enforce origin, identity, validation and existing domain restrictions. Adding a route requires updating the gate, inventory and tests together.

| Permission | Roles and data boundaries |
|---|---|
| owner | OWNER only, including the mixed dashboard, settings and cross-domain tools |
| schedule | OWNER, CLINICIAN and RECEPTIONIST. Appointment logistics and contact fields, no private notes |
| desk | OWNER and RECEPTIONIST. Website inquiries and callbacks |
| care | OWNER and CLINICIAN. Patient care, plans, notes, files and private communication |
| shop | OWNER and SHOP_MANAGER. Fulfillment, catalog and inventory. Restricted order responses omit payment objects, refund details, staff IDs and history reasons |
| identity | OWNER with fresh identity step-up for profile edits, invitations and linking |
| refund | OWNER with fresh refund step-up |


## Endpoint inventory under /api

| Method and path | Permission |
|---|---|
| `DELETE /admin/patients/:patientId/invitations/:id` | identity |
| `DELETE /admin/shop/products/:id` | shop |
| `DELETE /admin/shop/products/:id/images/:imageId` | shop |
| `GET /admin/appointments` | schedule |
| `GET /admin/appointments/:id` | schedule |
| `GET /admin/appointments/:id/schedule` | schedule |
| `GET /admin/callbacks` | desk |
| `GET /admin/dashboard` | owner |
| `GET /admin/messages` | desk |
| `GET /admin/messages/:id` | desk |
| `GET /admin/orders` | shop |
| `GET /admin/orders/:id` | shop |
| `GET /admin/patient-messages/conversations` | care |
| `GET /admin/patient-messages/conversations/:id` | care |
| `GET /admin/patient-messages/conversations/:id/voice` | care |
| `GET /admin/patient-messages/patients` | care |
| `GET /admin/patient-messages/patients/:patientId` | care |
| `GET /admin/patients` | care |
| `GET /admin/patients/:id` | care |
| `GET /admin/patients/:id/appointments` | care |
| `GET /admin/patients/:id/overview` | care |
| `GET /admin/patients/:patientId/care-plans` | care |
| `GET /admin/patients/:patientId/invitations` | owner |
| `GET /admin/patients/:patientId/photo-submissions` | care |
| `GET /admin/patients/:patientId/photo-submissions/:id/content` | care |
| `GET /admin/patients/:patientId/photos` | care |
| `GET /admin/patients/:patientId/photos/:id/content` | care |
| `GET /admin/patients/:patientId/routine-progress` | care |
| `GET /admin/patients/:patientId/visits` | care |
| `GET /admin/settings/schedule` | owner |
| `GET /admin/settings/shipping` | owner |
| `GET /admin/shop/categories` | shop |
| `GET /admin/shop/images/:imageId` | shop |
| `GET /admin/shop/products` | shop |
| `GET /admin/shop/products/:id` | shop |
| `GET /admin/shop/products/:id/inventory` | shop |
| `GET /admin/sms` | owner |
| `GET /admin/sms/preview/:patientId` | owner |
| `GET /admin/sms/settings` | owner |
| `GET /admin/treatment-categories` | owner |
| `GET /admin/treatments` | owner |
| `GET /admin/treatments/:id/image` | owner |
| `GET /admin/writing` | owner |
| `GET /notifications` | care |
| `PATCH /admin/appointments/:id/schedule` | schedule |
| `PATCH /admin/appointments/:id/status` | schedule |
| `PATCH /admin/callbacks/:id/status` | desk |
| `PATCH /admin/messages/:id/read` | desk |
| `PATCH /admin/orders/:id/status` | shop |
| `PATCH /admin/patients/:id` | identity |
| `PATCH /admin/patients/:patientId/care-plans/:id` | care |
| `PATCH /admin/patients/:patientId/visits/:id` | care |
| `PATCH /admin/writing/settings` | owner |
| `POST /admin/orders/:id/refunds` | refund |
| `POST /admin/orders/:id/test-payment` | owner |
| `POST /admin/patient-messages/conversations/:id/messages` | care |
| `POST /admin/patient-messages/conversations/:id/read` | care |
| `POST /admin/patient-messages/conversations/:id/voice` | care |
| `POST /admin/patient-messages/patients/:patientId/conversation` | care |
| `POST /admin/patient-messages/patients/:patientId/verify` | identity |
| `POST /admin/patients` | care |
| `POST /admin/patients/:patientId/care-plans` | care |
| `POST /admin/patients/:patientId/care-plans/:id/publish` | care |
| `POST /admin/patients/:patientId/invitations` | identity |
| `POST /admin/patients/:patientId/invitations/:id/link` | identity |
| `POST /admin/patients/:patientId/photo-submissions/:id/add-to-timeline` | care |
| `POST /admin/patients/:patientId/photo-submissions/:id/review` | care |
| `POST /admin/patients/:patientId/photos` | care |
| `POST /admin/patients/:patientId/photos/:id/publish` | care |
| `POST /admin/patients/:patientId/visits` | care |
| `POST /admin/patients/:patientId/visits/:id/correction` | care |
| `POST /admin/patients/:patientId/visits/:id/publish` | care |
| `POST /admin/settings/schedule/preview` | owner |
| `POST /admin/shop/categories` | shop |
| `POST /admin/shop/products` | shop |
| `POST /admin/shop/products/:id/archive` | shop |
| `POST /admin/shop/products/:id/images` | shop |
| `POST /admin/shop/products/:id/inventory` | shop |
| `POST /admin/sms/:id/retry` | owner |
| `POST /admin/sms/trigger` | owner |
| `POST /admin/treatment-categories` | owner |
| `POST /admin/treatments` | owner |
| `POST /admin/writing/suggestions` | owner |
| `POST /notifications/:id/read` | care |
| `POST /notifications/read-all` | care |
| `PUT /admin/settings/schedule` | owner |
| `PUT /admin/settings/shipping` | owner |
| `PUT /admin/shop/categories/:id` | shop |
| `PUT /admin/shop/products/:id` | shop |
| `PUT /admin/shop/products/:id/images/:imageId` | shop |
| `PUT /admin/shop/products/:id/images/order` | shop |
| `PUT /admin/sms/settings` | owner |
| `PUT /admin/treatment-categories/:id` | owner |
| `PUT /admin/treatments/:id` | owner |
| `PUT /admin/treatments/:id/image` | owner |

## Auditing and operations

AccessEvent stores actor, fixed action or route template, resource type, internal UUID when present, outcome, time and server correlation UUID. Collection requests record the collection or parent, not every row. The visits read includes private notes. API authorization and completion share a correlation identifier. Security events use separate server-generated identifiers. Unauthenticated failures go through H1 diagnostics. Operator grants have a null application actor and require a separate operator trail. Never collect request bodies, codes, message text, photos, identifiers in URLs at the proxy, or response payloads in tracing.

A required authorization event must persist before a protected handler runs. An unavailable audit table blocks access. Critical enrollment, session, recovery and staff changes record transactional events. HTTP completion is supplementary and asynchronous. A crash or a later write failure can leave an authorization without a completion. Investigate unmatched authorizations and alert on failed audit writes. Existing business audit records remain in place. The application exposes no audit history mutation or retrieval API.

Use a migration principal separate from the runtime. Restrict audit reads to designated reviewers, deny runtime UPDATE, DELETE and TRUNCATE on AccessEvent, and export to an encrypted append-only system with tamper detection. Review denials, grants, offboarding and unusual access daily. Reconcile role assignments regularly and after duty changes. Approve a retention schedule, legal holds, backup expiry and deletion procedures with the privacy lead before launch. These controls require infrastructure verification.

## Deployment and rollback

Back up and rehearse restoration of the H1/H2 database and keys. Keep provider egress blocked and approval switches disabled. Stop older application instances and drain requests before deploying the migration and new API together. The migration adds staff and audit tables, plus nullable session fields, and deletes existing ADMIN sessions. Patient sessions are retained. Never run the pre-MFA API against the upgraded system. Verify the nominated owner, role denials, idle expiry, audit writes and recovery before reopening staff access. To roll back, block staff traffic and stop workers first. Keep the additive schema, investigate and roll forward with MFA intact. If restoring a backup is unavoidable, invalidate staff sessions, pending challenges, old grants and potentially resurrected recovery codes before reopening. Keep H1 logging controls and H2 quarantine intact.

Build before running npm run backend:test:staff-security. The suite creates a disposable loopback PostgreSQL 17 container and uses fictional data and a controlled verification clock. The legacy feature suites use a test-only client that enrolls fictional owners through the real challenge endpoints. Use individual disposable loopback databases on ephemeral ports for those suites. Never point tests at development or production. Local tests do not verify real authenticator apps, trusted edge configuration, hardware key custody, operator identity controls, provider systems, independent penetration testing or legal compliance.

## Final review against ff4c720

### Confirmed corrections

- Password-only rollback risk. The migration locks the session table while retiring legacy staff sessions. A trigger rejects new legacy ADMIN sessions. Reserve a maintenance window for lock acquisition. The trigger does not validate a TOTP or protect against privileged SQL. Never mix old and new servers or silently replace an already applied migration.
- Recovery previously could consume codes with an incorrect encryption key. Check factor integrity first. The operator now writes and syncs the private grant before transaction commit. File creation failure rolls back database changes. Use an owner-only directory with trusted ancestors. Filesystem and database commits are separate. Discard output after any interruption or ambiguous exit, check audit state and issue a replacement if needed. Never reuse a path. An interrupted setup needs a new grant. Lost code display after enrollment requires the working authenticator and regeneration.
- Sensitive writes previously relied on earlier permission checks. Recheck session, account version, role, deadlines and scope under database locks in the mutation transaction. Bind browser step-up retries to the original actor and reject ambiguous encoded route paths. A verified scope can permit multiple operations within its window unless explicitly consumed. Revocation cannot recall committed provider work or stop ordinary requests already admitted.
- The alternate pnpm lock lacked the MFA dependencies. Both lockfiles now include the reviewed packages. Repeat advisory and provenance checks before release.

### Local verification and limits

The runtime inventory matched 95 existing operations plus five staff POST routes. This is a route coverage check, not an exhaustive live test of every role and response field. Separate Node processes and database connections exercised competing grants, enrollment, replay, recovery and owner changes. Five intentionally weakened disposable builds each failed the corresponding security test. The operator terminal check covered file mode, existing and symlink targets, output secrecy, rollback and first-owner restrictions.

Fresh PostgreSQL 17 and synthetic pre-H3 upgrades preserved comparison records and patient sessions while rejecting legacy admin session insertion. Chrome at 1440, 820 and 390 pixels exercised enrollment, retries, recovery, expiry and restricted navigation across fictional roles. A patient profile draft survived cancelled elevation and one successful retry. A clinical note draft was not independently exercised. No live provider or real account was used.

Monitor persistent lockouts for deliberate denial of access. A valid password can reveal the next authentication stage. Rate-limit at the trusted edge without recording challenge content. Budget storage and index growth for authorization and completion pairs, monitor audit latency and capacity, and rehearse outages. Audit storage failure can deny access. Review unmatched events and test restricted database privileges and downstream redaction separately. No production rollout, healthcare compliance or external control verification is implied.
