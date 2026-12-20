# Viva Derma — Render Release 1 preparation

Prepared December 19, 2026 from approved dev `37d6de807891543bee30d5c49a3b69c8ae4d32e4` (PR #26). Release branch `release/1`. This is a proposed deployment configuration for owner review. Public launch and paid provisioning remain unauthorized. The local application, private assets and existing database are outside this deployment.

## 1. Architecture and service settings

Use one Docker web service for the single public origin. Select a Viva Derma-only Render workspace so unrelated services do not share its regional private network. Render terminates public TLS, Nginx serves the existing M7 allowlisted `web/` artifact and proxies `/api` to Node on container loopback. The M7 API-only manifest and frozen lockfile install are used, and the migration CLI stays in a separate operator image. The image pins the verified Node 24.24.0 official multi-platform manifest with npm 11.21.3. Debian operating-system packages are installed from the maintained distribution repository. Record and review the actual versions on each build. The canonical npm graph and M7 artifact boundaries are frozen, while OS security packages can change. The images build for Linux amd64. The runtime runs as a non-root user and uses an init process to drain the gateway and application together. No persistent disk is required for the code or static marketing assets. Any later approved database-backed public product/treatment images require a separately reviewed read-only artifact or public media storage before those entries are published.

| Render field | Setting |
| --- | --- |
| Resource | Web Service (one instance) |
| Service name | `vivaderma-release-1` (confirm available and actual assigned hostname) |
| Repository | `AlinaMamaeva/vivaderma` from the connected private GitHub repository |
| Branch | `release/1` |
| Region | Ohio (US East) |
| Root directory / Docker context | Repository root (`.`) |
| Runtime | Docker |
| Dockerfile path | `deploy/Render.Dockerfile` |
| Build command | Docker handles the build. Leave native build command blank |
| Docker Command / start | Leave blank to use the Dockerfile `CMD`, `/usr/local/bin/vivaderma-release-start` |
| Pre-deploy command | `node /srv/vivaderma/api/release-check.mjs` (read-only configuration, DB identity and migration checksum gate) |
| Health check path | `/api/ready` |
| Port | `10000` (Nginx). Backend stays `127.0.0.1:3002` |
| Auto-Deploy | **Off**. Set during creation/Advanced if offered and verify Settings afterward |
| PR previews | Disabled for production |
| Instance type | Starter, 0.5 CPU, 512 MB RAM initial sizing. Retest actual traffic and memory |
| Instances / scaling | One instance with manual scaling |
| Render edge caching | Disabled initially. The gateway marks only reviewed hashed assets immutable |
| Shutdown delay | 40 seconds via `maxShutdownDelaySeconds` if configured through the Render API. The default is 30 seconds, then verify shutdown timing |
| Persistent disk | None |

Creating the web service starts its first deployment immediately. Wait for explicit approval before clicking **Deploy Web Service**, creating the database, using a Blueprint, or changing DNS. After creation only explicitly approved manual deployments of an exact reviewed release commit should occur. Keep the dev branch independent and never connect production to dev.

[Docker](https://render.com/docs/docker), [web services](https://render.com/docs/web-services), [deploys and auto-deploy settings](https://render.com/docs/deploys), [HTTP health checks](https://render.com/docs/health-checks), [regions](https://render.com/docs/regions).

## 2. Separate production PostgreSQL

| Render field | Setting |
| --- | --- |
| Resource | Render Postgres, new instance |
| Name | `vivaderma-release-1-db` |
| Database name | `vivaderma_release1` (the release gate requires this exact name) |
| Initial owner username | `vivaderma_release1_owner` |
| Runtime username | `vivaderma_release1_app` (separate limited SQL login) |
| Region | Ohio (US East), same workspace and region as the web service |
| PostgreSQL version | 17, verified security patch 17.12 or a subsequently reviewed 17.x security release |
| Entry sizing | Basic 256 MB (0.1c-256mb), 5 GB storage. Upgrade if testing or actual metrics require |
| External network access | Disable except temporary single authorized administrator IP during initial migration. Never leave `0.0.0.0/0`. |
| Connection | Direct internal URL to runtime role, TLS required. No PgBouncer for this deployment. |

The app uses a five-connection core pool, four limiter connections, one protected monitoring pool and one reserved payment coordination pool, for up to 11 per instance. Allow headroom for overlapping instances during deploy and administrator operations. The existing M1 `pipeline: true` is unchanged. The web-service migration gate checks actual database name, server version and all 23 applied migration hashes. Use a new empty database. Do not restore, import, seed or export the local clinical/dev database, photographs, fixtures, keys or backups. The reviewed migrations insert four existing treatment rows/category metadata. Products are initially empty. Owner-approved catalogue and public assets must be populated separately through reviewed public-only data preparation.

### First migration, after approval

1. Create only the new PostgreSQL instance above. Confirm the database name, server patch version and empty public schema in Render before proceeding. Temporarily allow the operator's exact public egress IP `/32` for the external connection. Use external TLS and the new owner role. Keep owner credentials outside the runtime service and repository.
2. From a clean checkout of the approved Release 1 commit, build the separate migration image with the existing frozen lock and Prisma 7.10.1:

   ```sh
   docker build --platform linux/amd64 --target migrations -f deploy/Render.Dockerfile -t vivaderma-release1-migrations .
   ```

3. In an approved, private terminal session, set `DATABASE_URL` to the Render **external direct owner URL**, with `sslmode=require&sslaccept=strict`. Preserve correct percent-encoding. Enter the secret through the password manager or secure prompt and do not echo or record it. The URL uses `vivaderma_release1_owner`, the actual Render external PostgreSQL hostname ending in `.render.com`, and `/vivaderma_release1`. Export it for the migration and status commands, then unset it. The migration image verifies the target and TLS certificate before applying `npm run db:migrate` (`prisma migrate deploy`). It refuses wrong databases and refuses to proceed on a partially applied or different history. Exact already-applied history with empty private and financial tables is a no-op. The migration guard refuses an initialized database containing private or financial records.

   ```sh
   docker run --rm -e DATABASE_URL vivaderma-release1-migrations
   docker run --rm -e DATABASE_URL vivaderma-release1-migrations \
     node_modules/.bin/prisma migrate status --config backend/prisma.config.ts
   ```

4. Connect using trusted PostgreSQL 17 `psql` and the same external target with system-CA certificate verification. Substitute the actual Render external hostname and enter the owner password at the prompt. Run from the release checkout root. After verifying database name, owner, version and migration count, enter the SQL and psql commands below. `\password` prompts for a fresh independent runtime password without placing it in SQL history.

   ```sh
   psql "host=<RENDER_EXTERNAL_DB_HOST> dbname=vivaderma_release1 user=vivaderma_release1_owner sslmode=verify-full sslrootcert=system" -W -v ON_ERROR_STOP=1
   ```

   ```sql
   SELECT current_database(), current_user, current_setting('server_version');
   SELECT count(*) FROM public._prisma_migrations
     WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL;
   CREATE ROLE vivaderma_release1_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
   \password vivaderma_release1_app
   \i deploy/render-release1-grants.sql
   ```

   The role can read the public catalog and narrowly scoped queue metadata, read migration hashes, and maintain only rate-limit buckets. Access to users, private photo tables and catalog or financial writes is denied. Verify privileges and confirm zero patient, user, clinical, photo, payment and order rows.
5. Save the independent runtime connection using Render's **internal direct hostname** and the runtime username/password, with `sslmode=require&uselibpqcompat=true`. The installed pg version implements libpq-compatible encryption-required mode for Render's self-signed internal certificates. It encrypts the connection but cannot authenticate that self-signed endpoint by a public CA. The exact same-region private network, restricted role, secret isolation and TLS transport check are essential. Do not disable Node's global TLS verification or use the external owner URL in the application. Verify Render's actual TLS and trusted network at preflight. Remove the temporary external allowlist entry after migration, grants and verification. Keep external access disabled when not in use.
6. The production web image contains no migration CLI or schema source. Its read-only pre-deploy check and startup both verify 23 applied migration names and SHA-256 checksums before serving. A later application schema change needs reviewed migration/backup/rollback procedures and a separate release revision.

[Render Postgres creation, encryption and networking](https://render.com/docs/postgresql-creating-connecting), [Prisma connection parameters](https://www.prisma.io/docs/orm/v7/core-concepts/supported-databases/postgresql), [PostgreSQL certificate verification](https://www.postgresql.org/docs/17/libpq-connect.html), [Render backup and recovery](https://render.com/articles/how-to-backup-and-restore-postgresql-databases).

## 3. Environment variables

The Docker image has fail-closed defaults. The startup check rejects a different mode, provider activation, unexpected host/origins, local database identity, wrong migration history or a reused rate-limit/operations secret. Set the following in Render's Environment UI after approval. Do not import the dev `.env`, and never expose a secret in a `VITE_*` variable or Docker build ARG.

| Name | Value / action |
| --- | --- |
| `DATABASE_URL` | New limited-role internal URL, `postgresql://vivaderma_release1_app:<NEW_PASSWORD>@<RENDER_INTERNAL_HOST>:5432/vivaderma_release1?sslmode=require&uselibpqcompat=true` (placeholder only) |
| `RATE_LIMIT_SECRET` | Independent new random 32-byte hex value (64 characters). Store as Render secret. |
| `OPERATIONS_TOKEN` | Separate new random 32-byte hex value (64 characters), for owner-restricted bearer monitoring. Store in Render and owner password manager. Never put in URLs. May omit if monitoring is not configured, in which case protected endpoint returns 404. |
| `RENDER_EXTERNAL_HOSTNAME` | Render built-in variable automatically set by platform. Verify actual assigned `*.onrender.com` hostname before deploying. |
| `CORS_ORIGINS` | Exact comma-separated origins `https://vivadermaclinic.com,https://www.vivadermaclinic.com,https://<ACTUAL_RENDER_HOSTNAME>` with no trailing slashes/spaces. |
| `NODE_ENV` | `production` |
| `PUBLIC_RELEASE_ONLY` | `true` |
| `AUTH_COOKIE_SECURE` | `true` |
| `PORT` / `BACKEND_PORT` / `BACKEND_HOST` | `10000` / `3002` / `127.0.0.1` |
| `TRUSTED_PROXY_CIDRS` | `127.0.0.1/32` (only Nginx-to-Node loopback) |
| `DATABASE_POOL_MAX` | `5` |
| `PRIVATE_PHOTO_WRITES` | `paused` in the dedicated public container only |
| `ACCOUNT_EMAIL_PROVIDER`, `SMS_PROVIDER`, `VOICE_PROVIDER`, `WRITING_PROVIDER` | `disabled` each |
| `ACCOUNT_EMAIL_APPROVED`, `SMS_ENABLED`, `SMS_EXTERNAL_APPROVED`, `SMS_WORKER_ENABLED`, `VOICE_EXTERNAL_APPROVED` | `false` each |
| `WRITING_EXTERNAL_APPROVED`, `WRITING_CLINICAL_ENABLED`, `WRITING_NONCLINICAL_ENABLED`, `WRITING_PATIENT_DATA_APPROVED` | `false` each |
| `CALLBACK_EMAIL_APPROVED`, `CALLBACK_SMS_APPROVED` | `false` each |
| `STRIPE_PAYMENTS_ENABLED`, `STRIPE_LIVE_PAYMENTS_ENABLED`, `STRIPE_TAX_ENABLED`, `DEV_CHECKOUT_ENABLED` | `false` each |

Leave `AUTH_JWT_SECRET`, `ADMIN_MFA_KEY`, `ACCOUNT_EMAIL_SECRET`, all Stripe/API keys, Resend, Twilio, OpenAI, writing, and private photo variables absent. No authentication, mock provider, real provider, clinical worker, checkout, booking or callback functionality is approved in public mode. Do not copy development encryption keys or configure backup receipt signing keys on the web host. The operational backup status remains unavailable until actual independent backup/recovery verification is configured. Public operation uses only the rate-limit cleanup worker. Independent secret values may be generated in an approved terminal with `openssl rand -hex 32`, twice, immediately stored in the owner password manager/Render. No real secret is supplied in this document.

## 4. Domain and security gates

After explicit deployment and DNS approval, add `vivadermaclinic.com` to the Render web service's Custom Domains panel. Render adds the `www` domain and canonical apex redirect. Confirm the actual `onrender.com` hostname first. At Porkbun, edit only the website DNS records:

| Type | Host | Answer |
| --- | --- | --- |
| ALIAS - CNAME flattening | blank (apex) | actual Render `*.onrender.com` hostname |
| CNAME | `www` | actual Render `*.onrender.com` hostname |

Remove conflicting A/AAAA/CNAME/URL-forwarding records for apex and `www` only after checking existing use. Preserve all unrelated MX, TXT, verification and other subdomain records. Verify both domains in Render and wait for valid managed TLS. Verify HTTPS redirects, certificates and both hostnames. Retain `onrender.com` during staging only if required. Disable the public Render subdomain after canonical domain verification when available, and verify Render health checks still succeed.

M8 headers are served by the gateway on all response classes, with strict CSP, no-store for HTML/API/error/private routes, immutable caching only for hashed assets, referrer/MIME/frame/permissions restrictions, and both diploma SPA routes plus underlying public assets. Nginx overwrites incoming forwarding headers and Express trusts only local Nginx. The initial conservative gateway keys rate limits by the actual immediate Render ingress peer, preventing header spoofing. It does not assume caller-controlled `X-Forwarded-For` or `CF-Connecting-IP` is trustworthy. **Before public launch**, obtain authoritative Render ingress behavior/trusted hop information, confirm client identity cannot be spoofed using multiple supplied forwarding headers and direct private-network requests, and confirm independent clients are not unnecessarily sharing one bucket. If that cannot be verified, public launch requires a reviewed ingress configuration or demonstrated acceptable shared-bucket capacity. Do not broadly trust proxy CIDRs or accept raw forwarding headers to bypass this gate.

Run post-approval hosting verification of public routes, policy absence, callback/login/registration/booking/checkout denial, actual client-IP controls, bearer-protected operational health, real TLS and headers, cache, native dependency audit/SBOM, approved public content, PostgreSQL backup/export and independent recovery test. Keep prior local H4 capacity constraints, M1 manual status, and provisional backup plan as previously documented. Owner must approve policy content and public catalog/media. This branch does not publish policy drafts or enable payments. Stripe verification and later payment onboarding remain separate milestones.

[Render custom domains](https://render.com/docs/custom-domains), [Render DNS setup](https://render.com/docs/configure-other-dns), [Porkbun ALIAS/CNAME instructions](https://kb.porkbun.com/article/85-how-to-connect-a-root-domain-when-web-host-wont-provide-an-ip-address), [Render TLS](https://render.com/docs/tls), [Render private networking](https://render.com/docs/private-network).

## 5. Estimated monthly costs (USD)

| Item | Initial paid tier | Monthly estimate |
| --- | --- | ---: |
| Render Hobby workspace, single owner | Hobby | $0.00 |
| Render web service | Starter, 0.5 CPU / 512 MB | $7.00 |
| Render PostgreSQL | Basic 256 MB | $6.00 |
| PostgreSQL provisioned storage | 5 GB × $0.30 | $1.50 |
| Domain TLS | Included | $0.00 |
| **Estimated initial total** |  | **$14.50** |

A Basic 1 GB database costs $19 compute, which would make the same service configuration $27.50/month. Standard web service ($25, 2 GB) with the Basic 1 GB DB and 5 GB storage is $45.50/month. Starter is an initial sizing estimate. Hosting performance and capacity must be measured. Pro workspace adds $25/month when needed for collaboration or isolation controls. Hobby supports a single owner with paid compute. Pro adds isolation and team controls. Hobby includes 5 GB outbound bandwidth and 500 standard pipeline minutes. Excess usage is billed according to current pricing. Two custom domains are included. No real-provider costs, domain renewal, taxes, extra disk, backups outside included recovery, or external monitoring are included. Paid database includes 3-day PITR on Hobby and on-demand logical exports. Confirm dashboard price and limits before approval. Free database expires after 30 days and is unsuitable for continuing public service.

[Render pricing](https://render.com/pricing), [Render managed Postgres pricing examples](https://render.com/hosting/postgresql), [Render usage and compute examples](https://render.com/articles/render-vs-aws-amplify-pricing-the-cost-of-an-always-on-worker).

## 6. Approval boundary

The preparation leaves paid resources, production service creation, DNS updates, migrations on a hosted database, automatic deployment and public exposure pending explicit owner approval. Stop after preparing and locally validating the release branch. After approval, provision the separate database first, migrate and verify it, then create the restricted web service with exact settings, run the hosting gates and request approval for domain/public launch. Keep the previous local worktrees and running services unchanged.

## 7. Local preparation evidence

Both Docker targets were built for Linux amd64 using the pinned Node image. Frontend TypeScript, production frontend build, Prisma generation and backend production build succeeded. The M7 packager produced the runtime artifact and the frozen production-only installation passed. Independently rebuilding the application stage produced 323 byte-identical packaged web, API JavaScript and manifest files. Native Sharp WebP encoding worked. The production CycloneDX SBOM contained 182 components, with Prisma CLI, Studio, Vite and TypeScript absent. The npm production audit reported zero vulnerabilities across all reported severities. The Docker build's secret-name lint heuristic flagged the literal `AUTH_COOKIE_SECURE=true` boolean only. The Dockerfile and build argument declarations contain no secret.

The local runtime inventory reported Node 24.24.0, npm 11.21.3, nginx 1.22.1 (`1.22.1-9+deb12u12`), OpenSSL `3.0.22-1~deb12u2`, libc `2.36-9+deb12u15`, ca-certificates `20250419~deb12u2` and tini `0.19.0-1+b3`. Verify security patch availability and native/license inventory again on the actual hosting build.

A disposable PostgreSQL 17.12 instance with encrypted internal transport and separate fictional owner/app roles passed guarded fresh installation, migration replay no-op and all 23 exact checksums. The proposed runtime permissions were tested on a fictional catalog and protected operations monitoring. Initial monitoring exposed a missing `sms_jobs.created_at` grant, which was corrected and retested. The role was denied access to user and photo tables and denied product inserts. The migration image refused a separately initialized database after a fictional private record was added. Public-only startup refused incorrect mode, a mock provider and the wrong database. Direct private registration, login, clinical, admin, checkout, booking and callback API calls were denied. Protected operations telemetry was available only with the correct token, all real/mock delivery and financial flags were disabled, and only rate-cleanup was enabled. The gateway passed CSP, HSTS response header, CORS, no-store/immutable cache, unknown host, diploma paths/assets and forged client forwarding checks. Chrome verified the actual packaged public routes and public-only restrictions at desktop and mobile widths without intercepted application data. Local smoke verification used 512 MB web and 256 MB database resource limits and graceful shutdown succeeded. This does not establish production capacity or actual public TLS or trusted client-IP behavior. The disposable database, network and fictional records were removed. No Render resource or DNS change was made.

The existing local development application was checked read-only after preparation. All 58 table fingerprints and one sequence matched its protected baseline, with only ordinary rate-limit counter activity. The original PostgreSQL volume, 23 migrations, five physical photographs, seven references, OWNER MFA, keys, previous backups, stash and unrelated listeners were preserved.
