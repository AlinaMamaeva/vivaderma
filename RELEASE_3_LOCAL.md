# Release 3 local rehearsal

Use a separate checkout without environment files. Keep real credentials and patient records out of it. The functional runner provisions a throwaway loopback PostgreSQL 17 database from the local Docker image and destroys it on exit. Only the Release 3 test selects this mode. The normal development server is the full application.

## Reproduce

Use the project Node version and installed dependencies. The optional HTTPS browser run also needs Chrome, OpenSSL and playwright-core available to the checkout, as in the other browser tests.

```sh
npm run backend:build
npm run build
npm run backend:test:functional -- release3
RELEASE3_BROWSER=1 npm run backend:test:functional -- release3
```

The browser run uses an ephemeral local certificate and browser context. Certificate exceptions apply only to that disposable test context. Requests to other origins are blocked. No preview server or test account remains after the run.

## Boundaries

RELEASE_3_LOCAL requires test mode, a dedicated functional_release3 database on loopback, independent disposable keys, one local HTTPS origin, mock account email and paused photo writes. The API allows specific methods and paths before invoking the original authorization and validation handlers. The frontend reads the same mode. Guest booking never grants ownership by matching an email. Staff appointment management requires the existing staff permissions and MFA. No new patient cancellation or rescheduling permissions are granted.

Clinical records, private images, messaging, skincare plans, storefront, payments, outbound notifications and provider integrations remain unavailable in this mode. The synthetic account email flow exercises registration and recovery without real delivery.

## Before any hosted change

Keep the existing staff-only service and public site unchanged. Never deploy the test flag, temporary certificate or fixture keys. A separately reviewed hosted mode must enforce the same route restrictions, trusted origin and proxy configuration, real secret management, secure account verification and delivery, and restricted worker permissions. Confirm OWNER access, clinic schedule and booking terms, privacy and retention decisions, staff responsibilities, and approval for the data and vendors involved. Verify hosted limits, cookies, account isolation and recovery with synthetic records before admitting patients.

For rollback, fence booking writes, preserve accepted requests for staff follow-up, restore the verified staff-only revision and configuration, and confirm patient APIs are closed. No schema migration is needed for this rehearsal.
