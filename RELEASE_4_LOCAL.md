# Release 4 local acceptance

Based on accepted Release 3 revision eeff069. This is a synthetic rehearsal only. No production entry point, schema migration, new dependency or hosted configuration is required.

## Reproduce focused checks

Use a clean checkout with the project dependencies, Docker and the existing PostgreSQL 17 image. Do not supply a development or production database or provider configuration.

```sh
npm run backend:build
npm run build
npm run backend:test:functional -- release4 clinical routine account-security --concurrency=2
```

The functional runner creates isolated databases, uses generated credentials and removes its own temporary resources. The Release 4 suite selects RELEASE_4_LOCAL in test mode on functional_release4. It requires loopback HTTPS, paused private file writes, mock account email and independent secrets. It rejects simultaneous selection of Release 3, staff-only or public-only mode. The ordinary development server still serves the full application.

## Acceptance

Use separate browser profiles for each synthetic identity. Never enter real information. Preview credentials, authenticator seed and temporary certificate material stay outside Git.

1. Open the verified patient's treatment history. Expand the published visit. Confirm that staff notes and unpublished drafts are absent.
2. Open the current plan and previous plan. Change a daily step, save optional feedback, refresh and check persistence.
3. Sign in as the synthetic owner with MFA. Find the same patient. Check the draft, private note, active and previous plans, routine progress and account linking status.
4. With the unverified patient, verify that private records remain unavailable. A matching email alone must never unlock care data.
5. Confirm that photo, messaging, notification, AI, transcription and commerce controls are unavailable.

The automated invitation test uses a mock email token, patient acceptance, a one-time code and owner identity confirmation with MFA step-up. Only fictional identity checks are simulated. No external inbox is connected to the preview.

## Hosted release gates

Keep staff-only production unchanged. Before real use, complete owner enrollment, confirm clinical role assignments and in-person identity procedures, approve privacy and retention practices, verify appropriate vendor arrangements, and separately review hosted routing, account email delivery, access auditing, recovery and rollback. Never enable the local rehearsal flag or reuse preview secrets in production.

## Manual acceptance record

On December 23, 2026, the reviewer confirmed that Release 4 passed local manual acceptance in the synthetic preview. This records the overall result for clinical records and personalized skincare management. Individual checklist items were not separately attested. Production activation remains deferred.
