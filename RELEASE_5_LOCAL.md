# Release 5 local acceptance

Based on accepted Release 4 commit 4222cee. This mode extends the booking and clinical previews with authenticated private photography. Publishing a photo shares it only with the verified patient linked to that profile. There is no public publication endpoint.

## Isolation

Use only generated test images and synthetic accounts. The test-only flag RELEASE_5_LOCAL requires functional_release5 on loopback, a fresh temporary workspace, paused external integrations and a dedicated data/release5-private directory. Only that isolated workspace uses integrity-v1 writes. Do not use a real photo directory, application secrets, existing backups or hosted databases.

## Focused verification

Use a clean checkout with the existing project dependencies, local PostgreSQL 17 Docker image, Chrome and playwright-core available as in the existing private-image browser suite.

```sh
npm run backend:build
npm run build
npm run backend:test:functional -- release5
npm run backend:test:private-storage
node --test test/privateImages.test.mjs test/privateImages.browser.mjs
```

The functional runner creates its own temporary database and private files. The H4 suite uses a separate synthetic database to exercise encrypted backup, authenticated recovery, integrity failures and reconciliation. Use the existing H4 operator guidance in PRIVATE_STORAGE_RECOVERY.md for storage review.

## Manual review

1. Use separate clean browser profiles for the synthetic patient and staff sessions. Local cookies are shared across ports on the same hostname.
2. Open the verified patient's timeline. Compare Before and After and check the three submission states. Submit a supplied synthetic sample.
3. Open the same profile in Patients → Before / After. Review a submission and promote it to the private timeline. Check that its review comments stay private.
4. Save a different sample as a clinic draft. Confirm it is invisible to the patient until staff publication. Refresh the patient page after publication.
5. Confirm the unverified account cannot see photos or upload controls. Sign out with a comparison open in a second tab and confirm the images disappear.
6. Keep messaging, notifications, AI, voice, storefront and payment actions inaccessible.

## Before hosted use

Require separate approval for hosted clinical access and photo writes. Confirm role assignments, identity verification, photo consent and retention procedures, vendor safeguards, private durable storage capacity, key custody, encrypted off-site recovery and audit monitoring. Validate compatible readers and a coordinated restore before any write activation. Rollback must fence writes and retain compatible readers. No public marketing rights are implied.

Manual acceptance passed on December 23, 2026, including private photo preview and patient gallery refresh. This approval covers local testing only.
