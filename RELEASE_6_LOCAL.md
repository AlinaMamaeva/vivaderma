# Release 6 local rehearsal

Manual acceptance passed for Releases 5 and 6 on December 23, 2026. The starting snapshot preserves the reviewed Release 5 worktree. No production or public activation is authorized.

RELEASE_6_LOCAL extends the isolated clinical and private photo modes. Use the functional runner with Docker PostgreSQL 17 and a clean checkout. Run npm run backend:build, npm run build and npm run backend:test:functional -- release6 messaging sms --concurrency=2.

Private conversations, unread counts, in-app notifications, patient consent, language preferences and clinic reminder scheduling use the existing handlers and permission checks. The account email and SMS queues use mock providers only. SMS testing needs a fictional North American 555-01xx number. Only synthetic identity proofs may be used. A simulated submission is not a carrier delivery receipt. No real webhook, callback delivery, AI, voice, checkout or payment action is available.

For local acceptance use separate browser profiles. Check a verified patient's conversation and notification bell, an unverified patient's denial, a staff reply, unread updates, SMS preferences and withdrawal of consent. Review the clinic timezone, reminder interval and quiet hours under SMS Notifications. Never enter a real number or clinical information.

Production dependencies include approved identity and messaging procedures, consent and retention policy, operator permissions, monitored queues, approved provider agreements and separate testing of real delivery and opt-out handling before activation.
