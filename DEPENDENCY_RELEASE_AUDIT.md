# M7 — Dependency security and reproducible release

Audit date: 2026-12-19. Reviewed dev base: `0aa24ebd4196513dbfe8ac452904753e8d1a8343`. Release 1 is the restricted public Viva Derma website. M6 remains deployed locally, and M1 manual verification is pending.

## Findings

| Severity | Finding and actual exposure | Disposition |
| --- | --- | --- |
| High | Installed Node.js 24.18.0 predates security fixes on the 24 LTS line. The December advisory includes high-severity HTTP/2, TLS identity and public-key parsing defects, including CVE-2026-143941, CVE-2026-143942, CVE-2026-143943 and CVE-2026-143948. Express uses HTTP/1.x and Release 1 disables real providers. Some affected features are therefore conditional, and no public exploit was demonstrated in this application. | Pin Node 24.24.0 for new builds with `.nvmrc`. Its bundled npm is 11.21.3. The official release archive was checksum-verified and tested in isolation. Updating the running local service requires separate controlled deployment. |
| High | The existing local PostgreSQL server and test image `postgres:17` are 17.11. PostgreSQL 17.12 fixes security defects, including authenticated SQL execution vulnerabilities (CVE-2026-6460, CVE-2026-116306 and CVE-2026-116317), and index-corruption bugs. Public endpoints do not grant direct SQL access. A compromised database role or vulnerable maintenance workflow would increase exposure. | Use 17.12 or a subsequently reviewed security-patched 17.x release for Release 1. Tested 17.12 in disposable containers. Preserve the running local database and existing tag. Review the upstream reindex and backup guidance before an authorized existing-database update. |
| Medium | The npm and pnpm locks resolve different package versions. Selecting either interchangeably produces different frontend artifacts. | Canonicalize the existing npm workflow and `package-lock.json` for installation, audits and release. Retain the pnpm lock and its override for historical/tooling compatibility. |
| Medium | Compiled backend output includes the legacy SQLite importer, demo account linking, admin seeding and maintenance CLI scripts. Also, the original npm manifest causes `npm ci --omit=dev` to install Prisma CLI/Studio and TypeScript through Prisma Client's optional peers. The initial runtime install contained 315 package paths. | Package only the generated web and required backend runtime files. Generate an API-only manifest from the original production dependencies and overrides and retain the canonical lock byte-for-byte. The resulting frozen install contains 184 package paths, excluding CLI/Studio, Vite and TypeScript. |
| Low | Calls to `npm ci` on the full tree report install lifecycle scripts awaiting review. Vite's CSS tooling and some migration tools have license obligations. A few package metadata entries lack a license identifier. | Preserve explicit warnings, review install scripts per target platform and retain license notices. Validate the separately installed production graph and native image encoding. |

No npm package vulnerability was reported by the current advisory registry. The full and production-only npm audits against both the original and clean-installed graphs, both pnpm audits, the patched npm audits and the generated production package audit each reported zero critical, high, moderate, low or informational findings. Registry coverage excludes the Node executable, database server, bundled native libraries, OS packages and vulnerabilities absent from the advisory feeds. The existing Effect override to 3.22.1 already fixes [GHSA-7589-6fvf-x4pw](https://github.com/advisories/GHSA-7589-6fvf-x4pw). Prisma's config tooling uses this dependency and the production-only installation excludes it. npm package dependency versions and both lockfiles remain unchanged.

Upstream references: [December Node.js security release](https://nodejs.org/en/blog/vulnerability/december-2026-security-releases), [Node.js 24.24.0](https://nodejs.org/en/blog/release/v24.24.0/), [PostgreSQL security advisories](https://www.postgresql.org/support/security/), [PostgreSQL 17.12 release notes](https://www.postgresql.org/docs/17/release-17-12.html).

## Dependency inventory and compatibility

There is a single root manifest for frontend and backend. The npm lock is version 3, pnpm lock is version 9. The npm lock contains 435 package paths and 432 distinct names and versions. The pnpm lock contains 429 distinct names and versions. Both were audited with their own package manager. npm is already documented in the README and used by the builds, Prisma migration commands and functional runner. pnpm 11.25.0 was used for the alternate-lock audit. Neither lock was regenerated. Examples of differing resolutions are Vite 8.3.8 versus 8.4.2, React Router 8.5.2 versus 8.5.4, Sass 1.108.2 versus 1.109.0 and Rolldown 1.2.19 versus 1.4.0 (npm then pnpm). The database driver, Prisma and Stripe versions agree.

| Component | Canonical resolved version | Role |
| --- | --- | --- |
| Node.js and npm | 24.24.0 LTS, 11.21.3 | Release build and runtime toolchain. Original local toolchain was 24.18.0 and 11.16.0 |
| Prisma CLI, Client and PostgreSQL adapter | 7.10.1 each | CLI for generation/migration, client and adapter for runtime |
| pg and pg-pool | 8.23.1 and 3.14.0 | M1 `pipeline: true` and isolated transaction recovery retained |
| PostgreSQL | 17.12 tested | Dedicated Release 1 database on major version 17 |
| Stripe | 23.3.0 | Financial SDK, imported by the backend. Providers and dispatch disabled in Release 1 |
| Sharp and libvips | 0.35.6 and 8.18.8 | Native prebuilt platform optional packages, public and private image code |
| libheif, librsvg, libwebp | 1.23.7, 2.63.4, 1.6.0 | Observed macOS Sharp bundled libraries |
| FFmpeg and FFprobe | 9.1 | Local voice/audio regression tooling, optional for disabled Release 1 voice features |
| React and React DOM | 19.3.1 each | Frontend production bundle |
| Vite / Sass / TypeScript | 8.3.8 / 1.108.2 / 7.0.2 | Build-only tools |
| Effect | 3.22.1 | Pinned Prisma config transitive dependency |

The root manifest's 25 production declarations include browser packages and one type-only declaration (`@types/qrcode`). The root development declarations include Prisma CLI, Vite, Sass, TypeScript and type packages. `@types/node` targets newer Node APIs than local Node 24. The exact build and regressions ran on Node 24. No Node 26-only runtime defect was observed, and no type dependencies were changed. The runtime imports Stripe, Twilio, OpenAI and clinical service modules, so the supported build retains their locked dependencies while public-only routing and startup prevent activity. Removing entire disabled feature implementations would require a separate architectural change.

Sharp uses optional, platform-specific packages. Its published high-severity [libvips advisory](https://github.com/lovell/sharp/security/advisories/GHSA-f88m-g3jw-g9cj), [libheif advisory](https://github.com/lovell/sharp/security/advisories/GHSA-rgj7-g3m4-5g8c) and [librsvg advisory](https://github.com/lovell/sharp/security/advisories/GHSA-wq5f-xc86-pv6w) are outside the installed affected ranges. Public-only mode excludes private image upload and other clinical routes. Review the target architecture's actual native inventory and OS security advisories before public launch. See [Sharp platform requirements](https://sharp.pixelplumbing.com/install/), [Prisma 7 system requirements](https://www.prisma.io/docs/orm/v7/reference/system-requirements) and [FFmpeg releases](https://ffmpeg.org/download.html).

CycloneDX inventories were generated using npm's supported `npm sbom` command. The complete lockfile SBOM includes 432 components and the tested production package includes 182 distinct components across 184 installed package paths. The installed versions match the canonical lock. The SBOMs are local review artifacts outside the source and public package.

### License inventory

The canonical lock primarily contains MIT, Apache-2.0, ISC and BSD licenses. Other entries include LGPL-3.0-or-later for Sharp's libvips packages, MPL-2.0 for Lightning CSS build tooling, EPL-2.0 for Prisma Studio's `elkjs`, and Unlicense and BlueOak-1.0.0 for some packages. Missing lock metadata for `busboy` and `streamsearch` was checked against their installed MIT-style license files. The runtime SBOM resolved license metadata for all 182 components and contains MIT, ISC, Apache-2.0, BSD-2/3-Clause and LGPL-3.0-or-later. The local FFmpeg binary was built with `--enable-gpl --enable-version3` and identifies as GPL-3.0-or-later. Do not package host FFmpeg/FFprobe binaries for Release 1, where voice is disabled. Before public distribution, retain appropriate copyright and license notices for the bundled frontend and dependencies and review third-party native redistribution requirements with the chosen host. See [FFmpeg licensing](https://ffmpeg.org/legal.html). This inventory is a technical review. The owner still needs distribution and policy approval.

## Legacy SQLite and artifact boundaries

The legacy `server/index.mjs` and historical `backend/src/scripts/import-sqlite.ts` use Node's built-in `node:sqlite`. No external SQLite database driver is required by the application. The importer opens the historical file read-only and is retained for authorized migration/recovery work. The legacy server and historical data are retained. Neither is included in the Release 1 API or web package. Root source, tests, `.env` files, `data`, local databases, private photographs, backups, development fixtures, seed/mock scripts, test databases and backup/operations CLI material are excluded from release packaging. The normal local source and development builds keep their existing behavior.

`npm run release:package` consumes reviewed production builds and creates two directories under a new, explicitly provided output path outside the checkout. `web/` contains the frontend HTML, hashed Vite assets and the fixed list of existing public static assets. Unapproved draft chunks and recognized draft text are rejected, and unexpected asset types, symlinks and source maps fail packaging. `api/` contains the compiled runtime modules, a generated production manifest and a byte-identical copy of `package-lock.json`. The backend CLI `scripts/` directory and other source files are excluded. Install native modules in this API directory on the target platform. The output directory is created exclusively and an existing directory cannot be overwritten. Existing public marketing assets remain subject to the owner approval checklist.

Keep the database migration tools in the separately reviewed source checkout with development dependencies, separately from the public API service. A clean build in an isolated, credential-free checkout is still mandatory. Serve only `web/` as static content and route `/api` to the private API service. Neither the API package nor the source checkout is a web document root. Public Release 1 must have a separately provisioned clean database and approved public catalog/media. Never copy or restore the existing development database, historical backups, fictional test data or private storage to a public or release environment.

## Canonical installation and build

Use Node.js `24.24.0` and bundled npm `11.21.3` for the reviewed build. Obtain the runtime from the official distribution and verify its published checksums. Use the current reviewed security patch within Node 24 LTS in subsequent releases after rerunning the checks. No application dependency upgrades or dependency-manager migration are required.

From a clean reviewed checkout, with no copied `.env` or local datasets:

```sh
node --version
npm --version
npm ci
npm audit
npm audit --omit=dev
npm run typecheck
npm run backend:typecheck
npm run build
npm run backend:build
npm run release:package -- /absolute/new-release-directory
```

The backend commands invoke `npm run db:generate` (Prisma Client generation using the reviewed schema). Production frontend builds use the default Vite production mode, with no `policy-preview` build or `VITE_*` secrets. Use relative `/api` routing or an approved public API origin. Existing local `VITE_API_BASE_URL` settings must not leak into a deployment build. npm's frozen install and target-platform optional packages are documented in [npm ci](https://docs.npmjs.com/cli/v11/commands/npm-ci/) and Sharp's installation guide. Do not disable optional dependencies globally because Sharp uses them for native binaries. Full install warnings name `@parcel/watcher`, `@prisma/engines`, `fsevents` and `prisma`. These warnings were preserved during testing. Review any required lifecycle scripts individually on the deployment builder.

Provision the separate production database on a reviewed security-patched PostgreSQL 17 release (17.12 tested). The test image was `postgres:17.12` with manifest digest `sha256:1b1eb5b6a5814539681da4115da7c68dba070af277f94e0a771b05d3b2ff4b3a`. Verify the image digest, platform, OS and patch status for the chosen host. Use a restricted runtime database role and separate migration credentials. From the full reviewed checkout, securely set `DATABASE_URL` for that new database and verify its identity before running `npm run db:migrate` (Prisma migrate deploy applies the 23 existing migrations). Check `node_modules/.bin/prisma migrate status --config backend/prisma.config.ts` against that same database. Do not run the SQLite importer, seed or mock tooling during public release provisioning.

In `/absolute/new-release-directory/api`, run:

```sh
npm ci --omit=dev
npm audit --omit=dev
npm start
```

Set configuration in the hosting service before startup, including `NODE_ENV=production`, `PUBLIC_RELEASE_ONLY=true`, the dedicated production `DATABASE_URL`, an independent `RATE_LIMIT_SECRET`, explicit HTTPS `CORS_ORIGINS` and a protected `OPERATIONS_TOKEN` when monitoring is configured. Maintain the real and mock providers, payments, tax, callback delivery, account registration and clinical approval flags in their disabled/unapproved state per `PUBLIC_RELEASE_M6.md`. Keep provider credentials absent and public product/treatment image storage separate. Do not mount private clinical storage. Configure HTTPS, trusted proxy CIDRs, least-privilege networking and correctly scoped public and protected health routes at the deployment host. The existing normal local configuration, including `PRIVATE_PHOTO_WRITES=integrity-v1`, is unaffected by packaging.

For Linux use a supported architecture and libc, OpenSSL, zlib and libgcc as needed by Prisma's tools/runtime. Sharp requires its matching native binary and libvips for that platform. Build and install dependencies on the target platform, and retain its specific SBOM and native library inventory. FFmpeg/FFprobe are required for approved voice decoding in normal clinical mode. The public mode disables that functionality and does not require them. Chrome is regression tooling. No real external provider is required or enabled for any test or release build.

## Verification

Clean npm installation with a fresh cache succeeded using Node 24.18.0/npm 11.16.0 (349 package paths), and the build was repeated from a frozen clean installation using Node 24.24.0/npm 11.21.3 (349 paths). The frontend and backend TypeScript checks and production builds passed on both. The two independently built release packages had identical byte-level content for all 141 web files and 180 backend JavaScript files plus both API manifests. The production-only package installation succeeded without the Prisma CLI, Vite, TypeScript or Studio, and native Sharp image encoding passed.

The existing test runner passed all 18 functional suites on both toolchains and passed all 18 under seeded concurrent execution (seed 271828, concurrency 3) with patched Node.js and PostgreSQL 17.12. The test run used a scratch Docker selector that redirected only disposable `postgres:17` test invocations to the exact 17.12 tag. No application container, original Docker tag or volume was changed. The functional suites include M1 rollback/timeout recovery and the prior negative controls, M5 orders/refunds/Stripe reliability with fictional provider responses, M6 public-only API access restrictions, and booking, authentication, photos and other application services. H1–H5 focused security checks passed 12/12, including H4 authenticated backup and isolated recovery (4/4), shared limiter resilience and registration privacy. H6 operational failure suites passed 3/3. The H4 scheduler passed 5/5. The Chrome privacy, registration, public-release and policy-draft checks passed 21/21, including direct draft-route and preview-artifact isolation. The artifact regression passed and verifies ignored local/legacy canaries, draft chunks, draft text in JavaScript and HTML, symlinks, existing destinations and the unchanged lock. No tests were skipped. Two initial patched security runs stopped when the scratch image selector rejected the existing H2 invocation and H4 network-free recovery container. Expanding the selector only to those existing disposable formats resolved the harness errors. The packaged API initially reported unready under the loopback HTTP CORS origin, as required by production configuration. Repeating with a fictional HTTPS origin passed. These were harness/configuration corrections without changes to application or existing test behavior.

The **actual packaged, production-mode** API was tested with a new PostgreSQL 17.12 database and all 23 migrations. Requests authenticated with a unique protected operations token, liveness and readiness passed, private monitoring and restricted API bypasses were denied, and delivery and clinical/financial workers were disabled. Actual Chrome requests through the packaged frontend and backend at 1440px and 390px successfully displayed a fictional catalog and treatments without making private API requests or showing purchasing, registration or draft-policy functionality. This is local integration evidence, with a loopback proxy and a fictional HTTPS CORS configuration. Hosting ingress, a real public domain, production TLS and provider operations remain unverified.

## Protected-resource verification

The read-only pre/post M7 comparison matched all 58 main database table fingerprints and the one sequence. PostgreSQL statistical write counters had zero deltas and the statistics reset marker matched. Main dev remained at the requested baseline and matched its local origin/dev reference with a clean working tree. The original M6 frontend/backend process identities and readiness/liveness passed. The original PostgreSQL volume, 23 historical migration checksums, five physical photograph objects and seven references, accounts, clinical and financial records, OWNER enrollment/MFA/recovery codes, keys, existing protected backups and Daily Skincare Tracker stash were verified preserved. The original configuration and `PRIVATE_PHOTO_WRITES=integrity-v1` and disabled-provider settings matched. No encrypted USB recovery storage was accessed. The local PostgreSQL server remains 17.11. Public-only testing and all writes used independent disposable databases and fictional data. No main database migration, commit, push, merge, deployment or restart occurred.

## Remaining production requirements

- Approve the five unpublished owner policy drafts, verified business information and approved public catalog and marketing content in `RELEASE_POLICY_OWNER_APPROVAL.md`.
- Use the security-patched Node 24 and PostgreSQL 17 baseline. Scan and approve the exact hosting OS, image digest, native libraries and target SBOM. The local M6 service and its original database were left running and require a separate authorized patch rollout, with backup/recovery and the PostgreSQL minor release upgrade guidance reviewed first.
- Provision and verify a clean, independent production database, public-only storage, HTTPS/ingress, restricted credentials, monitoring, encrypted backup/recovery, operational capacity and deployment rollback. Keep retention proposals provisional and maintain the existing M6 restrictions.
- Real Stripe onboarding, sandbox validation and live payment activation remain a later release requirement. No mock result constitutes verification of a real provider.
- Retain the original H4 capacity and incident limitations, the M2 original FFmpeg incident uncertainty and M1 manual verification as pending.
