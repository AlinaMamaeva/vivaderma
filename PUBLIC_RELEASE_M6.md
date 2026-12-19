# M6 — Public Release Pages and Policies

Base `a79e4ce4631b482a2c465c80051194d93539162e`. Worktree `feature/release-policies`. Release 1 is a public informational and retail-browsing website. Real Stripe onboarding, patient workflows, online payments, additional shop features and Claude integration remain separate tasks. This change is prepared for local review only.

## Public-page audit

| Existing area | Findings and M6 treatment |
| --- | --- |
| Navigation and footer | The existing header, footer, typography, colors and layout are reused. About the Clinic and Before / After were Coming Soon placeholders. Omit those links; `/about` redirects to the existing About Angura page, and Before / After has a general unavailable fallback. Release 1 hides booking, account, cart and contact submission actions. |
| Existing legal pages | The old footer accepted optional external privacy, terms and combined shipping/returns URLs. No approved text or configured public URLs were established. Five internal owner-preview draft pages are now available, with a draft navigation section and a distinct public-only website-information page. An approved HTTPS external policy can still be linked explicitly through the existing footer configuration. |
| Business information | The existing project lists Viva Derma, Angura, a direct email, text contact and Instagram. These are reused. A physical address or legal entity was not established, and no address was invented. The optional address and additional policy URL fields require confirmed values. |
| Treatments | Existing public treatment catalog and summaries are reused. The local published catalogue contains Pore-Clearing Facial, Customized Facial, In-Person Acne Consultation & Facial and Virtual Acne Consultation. All four have summaries and details. The Pore-Clearing Facial has no listed price and none has a catalog image. The other three have existing prices. Confirm the missing price, whether images are desired, and all content for public use. Public-only mode hides booking and withholds the explicitly named preparation/aftercare fields at the API. Listed prices are labeled USD. |
| Product catalog | Existing shop, filters, product detail, availability and product image endpoints are reused. The read-only local audit found one active product (Gentle Hydrating Cleanser) and two archived products. The active cleanser has an existing summary, size, one image and a listed USD 35.00 price. Its detailed description, ingredients, usage and precautions are blank. No missing product text or treatment price was invented. Product descriptions, prices, image permissions and actual public inventory require owner confirmation. Published products remain browsable and prices are labeled USD. Purchase controls disappear and the site explains that online purchases and payments are unavailable. |
| Checkout and account pages | Direct cart, checkout and payment-result links in public-only mode render a factual purchase-unavailable page. Account, administration, registration, recovery, booking and all private workflows have no public UI routes and show a generic unavailable page. The corresponding backend routers are never mounted in this mode. |
| Contact and other public pages | Home, About Angura, Diplomas, Partners, Contact and catalog pages remain informational. Contact retains the existing direct channels and removes the online callback form in Release 1. Confirm public credential documents, partner relationship and marketing content before public deployment. |

## Policy drafts and publication gate

The five preview routes are `/privacy-policy`, `/terms-and-conditions`, `/refund-return-policy`, `/shipping-policy`, and `/appointment-cancellation-policy`. Each page is a draft using existing contact facts and the release's actual constraints. No return eligibility or deadline, shipping rate or guarantee, appointment fee, legal entity/address, clinical privacy provision or compliance claim is invented. Retail and clinic policy drafts are separate. See `RELEASE_POLICY_OWNER_APPROVAL.md` for all missing information and publication decisions.

The preview is available in Vite development, or a dedicated local build with `vite build --mode policy-preview --outDir <private-review-directory>`, when the backend site mode is full. A standard production build excludes the draft text and draft chunk, even if the former preview environment flag is present. The distinct `policy-preview` mode is for a private owner-review artifact only. The Release 1 server mode suppresses draft links and routes even with an explicit owner-preview build. The public site shows factual website and payment availability information while awaiting final policy approval. There are no unfilled legal placeholders on public routes. Approved policy URLs may be configured after owner sign-off, or approved content can be promoted to public pages through a reviewed publication change. Until then the policy-publication requirement for business verification remains open.

## Release-only configuration and security boundary

- `PUBLIC_RELEASE_ONLY=true` is an explicit backend configuration. The default false retains the existing local application. The frontend reads `/api/site-mode` before mounting authentication or private routes. A missing or invalid mode response falls back to public-only browsing. Reload the frontend after changing the server mode.
- The public-only API registers the public catalog and public product read routers, the site-mode and health endpoints, and the existing bearer-protected operational monitoring endpoint. It excludes all account, administration, booking, contact submission, cart, checkout, order, financial and SMS routers. Treatment preparation/aftercare and clinic-schedule endpoints are unavailable. Private images remain outside public storage and private endpoints cannot be reached even with an existing session. The public-only app prevents launching the payment, callback, notification, SMS and account-processing workers; rate-limit cleanup remains available.
- Server startup rejects public-only configuration with real or mock provider modes, enabled checkout/tax or external approval flags, Stripe keys or development checkout enabled. Stripe and development checkout also explicitly honor public-only mode. Operational monitoring reports provider and worker status under the existing service authorization. Neither the figure of a configured mock nor a real credential enables provider operations in this mode.
- Run the Release 1 deployment with `PUBLIC_RELEASE_ONLY=true` and a standard production frontend build (`npm run build`, Vite production mode). Omit provider secrets, use disabled providers and approval flags, separate public data and approved catalog images, and HTTPS/CORS, an independent production rate-limiter secret, readiness, rate limiting and protected monitoring. Public-only readiness does not require clinical authentication keys or private photo storage. Keep the approved public image storage independently provisioned. The normal/full mode retains its existing H6 readiness requirements. Use the same-origin `/api` routing or an explicitly approved public API origin, and remove the development loopback `VITE_API_BASE_URL` from the public frontend build. Serve the production build only, never repository files, preview assets or directories containing private images or backup material. The draft module and preview artifact are unsuitable for public deployment. Clinical records and fictional patient fixtures must not be copied into the public deployment. Require a separately provisioned, clean production PostgreSQL database and approved public dataset and storage. Never publish, restore, copy or migrate the existing local development database or private photo volume to a public environment. This separation is a public launch prerequisite.
- Real payment, orders, clinical approval, registration and clinical data handling remain separate review and deployment decisions. This release preparation has not been deployed publicly or locally to the main environment. The website is not yet represented as Stripe-approved. The [Stripe website checklist](https://docs.stripe.com/get-started/checklist/website) requires clear products/services, currency, customer contact, applicable fulfillment policies, privacy policy and business address where applicable. Owner approval and final publication are outstanding.

## Exact changed-file list

- `.env.example`
- `PUBLIC_RELEASE_M6.md`
- `RELEASE_POLICY_OWNER_APPROVAL.md`
- `backend/.env.example`
- `backend/src/config/environment.ts`
- `backend/src/config/stripe.ts`
- `backend/src/controllers/operations.ts`
- `backend/src/index.ts`
- `backend/src/routes/clinic-management.ts`
- `backend/src/routes/index.ts`
- `backend/src/schemas/environment.ts`
- `backend/src/services/callback-notifications.ts`
- `backend/src/services/health.ts`
- `backend/src/services/shipping.ts`
- `backend/test/release-policies.test.mjs`
- `backend/test/run-functional.mjs`
- `src/App.tsx`
- `src/clinicContact.ts`
- `src/components/Footer.tsx`
- `src/components/Header.tsx`
- `src/context/ReleaseContext.tsx`
- `src/main.tsx`
- `src/pages/PolicyDrafts.tsx`
- `src/pages/PolicyPage.module.scss`
- `src/pages/RequestPage.tsx`
- `src/pages/Shop.tsx`
- `src/pages/SiteInformation.tsx`
- `src/pages/Treatments.tsx`
- `src/pages/policyPaths.ts`
- `test/privateImages.browser.mjs`
- `test/registration.browser.mjs`
- `test/releasePolicies.browser.mjs`

## Verification and preservation

| Check | Result |
| --- | --- |
| Frontend/backend TypeScript and production builds | 4/4 passed. The default production build contains no PolicyDrafts chunk or draft text. The explicit preview build completed separately. |
| Backend functional regression | 18/18 passed on the final source, including M1 driver and M5 financial controls and the new public-mode suite. |
| Public-only production-mode isolation | Passed with fictional active/draft products, published photo and patient account, and a valid previously issued session. Direct private, financial, registration, checkout, webhook, administration and contact attempts were denied, including alternate URL forms. Published catalogue reads worked; unpublished products and private IDs were inaccessible. Every persistent test-table fingerprint other than rate-limit buckets matched. Real and mock misconfiguration controls failed closed. Protected monitoring reported delivery disabled and all workers except limiter cleanup disabled. Production-style readiness passed without a mounted private-photo directory. |
| H1–H5 security and privacy suites | 12/12 passed, including shared rate limiter, registration privacy, staff and authenticated private-storage recovery. |
| H6 operations | 3/3 passed on the final source, including protected monitoring, lock-loss fencing, controlled photo-reference failure and shutdown recovery. |
| H4 image scheduler | 5/5 passed. |
| Existing Chrome privacy and registration | 14/14 passed. |
| Release 1 Chrome tests | 7/7 passed. All five draft pages were navigable via the footer and keyboard at 1440 and 390 pixels. Public browsing, unavailable routes, hidden drafts and fail-closed site-mode handling passed. No horizontal overflow was observed in the exercised views. |
| Actual Release 1 backend and Chrome | 2/2 passed at 1440 and 390 pixels with a newly provisioned disposable PostgreSQL database and fictional records. Browser requests reached the real catalog/site-mode API with zero private or payment API requests. |

The initial isolated test fixture required corrections to conform to the unchanged linked-patient identity and photo-publication timestamp constraints. Both fixture corrections were completed before the successful final checks. Existing security assertions have been retained. The historic FFmpeg stability observation remains documented; the final sequential functional run passed the unchanged voice suite. No dependency changes, migrations, real-provider calls, visual redesign or public deployment were made. Disposable test database containers were removed after the runs.

### Protected-resource comparison

The read-only before/after M5 checks matched all 58 main database table fingerprints and the one sequence, with zero PostgreSQL write-counter differences and no statistics reset. The existing frontend/backend processes remained running and healthy. The original PostgreSQL volume, 23 migration checksums, five photograph files and seven references, accounts, clinical and financial records, OWNER enrollment/MFA and recovery codes, encryption keys, previous signed backups and Daily Skincare Tracker stash were preserved. The original config fingerprint, `PRIVATE_PHOTO_WRITES=integrity-v1` and disabled real-provider configuration matched. No encrypted USB storage was accessed. M1 manual verification remains recorded as pending.

The main `dev` worktree is clean and synchronized at the expected baseline. The M6 feature worktree is still at that commit with 23 modified tracked files and nine new untracked files, totaling 32. Nothing is staged. No commit, push, merge, deployment or M7 work took place.

## Final approval review

The final review confirmed the public-only router boundary, disabled provider startup checks, disabled financial/clinical workers, public catalogue availability, protected monitoring and the separate clean production database requirement. Existing private-photo and patient sessions cannot authorize a route that was never mounted. The reviewed scope remains exactly 32 files. The only final-review implementation adjustments were to require the explicit Vite `policy-preview` mode for a built draft artifact (rather than a production environment flag), and suppress unpublished preparation/aftercare in the public frontend even if a mismatched response contains them. Existing public-mode API filtering and default normal-mode content remain intact. The ordinary production build passed even with the former preview flag set and contained neither draft text nor a PolicyDrafts chunk. The seven Release 1 browser tests and focused public-only, normal authentication and shop functional suites (3/3) passed. Both TypeScript checks and ordinary builds passed. A new review-only preview artifact was built outside the public dist folder. Policy approval and publication remain an explicit public launch gate. No policy approval was assumed.
