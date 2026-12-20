# syntax=docker/dockerfile:1
# Official Node 24 LTS manifest verified for linux/amd64 and linux/arm64.
FROM node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS base
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates openssl && rm -rf /var/lib/apt/lists/*
RUN test "$(node --version)" = v24.24.0 && test "$(npm --version)" = 11.21.3

FROM base AS dependencies
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci --include=dev

# Separate operator-only migration target. Never the public web runtime.
FROM dependencies AS migrations
COPY backend/prisma.config.ts backend/prisma.config.ts
COPY backend/prisma backend/prisma
COPY deploy/render-release1-migrations.mjs deploy/render-release1-migrate.mjs deploy/
RUN node deploy/render-release1-migrations.mjs /tmp/release-migrations.json
CMD ["node", "deploy/render-release1-migrate.mjs"]

FROM migrations AS build
COPY index.html tsconfig.json vite.config.ts ./
COPY src src
COPY public public
COPY backend/tsconfig.json backend/tsconfig.json
COPY backend/src backend/src
COPY scripts/package-release.mjs scripts/package-release.mjs
RUN npm run typecheck && npm run build && npm run backend:build \
    && npm run release:package -- /release \
    && cd /release/api && npm ci --omit=dev \
    && test ! -e node_modules/.bin/prisma && test ! -e node_modules/vite && test ! -e node_modules/typescript \
    && node --input-type=module -e "import sharp from 'sharp'; await sharp({create:{width:2,height:2,channels:3,background:'white'}}).webp().toBuffer()"

FROM base AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends nginx tini && rm -rf /var/lib/apt/lists/*
COPY --from=build /release/web /srv/vivaderma/web
COPY --from=build /release/api /srv/vivaderma/api
COPY --from=build /tmp/release-migrations.json /srv/vivaderma/api/release-migrations.json
COPY deploy/render-release1-check.mjs /srv/vivaderma/api/release-check.mjs
COPY deploy/render-release1-nginx.conf /etc/nginx/vivaderma-render.conf
COPY --chmod=755 deploy/render-release1-start.sh /usr/local/bin/vivaderma-release-start
WORKDIR /srv/vivaderma/api
ENV NODE_ENV=production PUBLIC_RELEASE_ONLY=true AUTH_COOKIE_SECURE=true \
    BACKEND_HOST=127.0.0.1 BACKEND_PORT=3002 PORT=10000 TRUSTED_PROXY_CIDRS=127.0.0.1/32 \
    DATABASE_POOL_MAX=5 PRIVATE_PHOTO_WRITES=paused \
    ACCOUNT_EMAIL_PROVIDER=disabled SMS_PROVIDER=disabled VOICE_PROVIDER=disabled WRITING_PROVIDER=disabled \
    ACCOUNT_EMAIL_APPROVED=false SMS_ENABLED=false SMS_EXTERNAL_APPROVED=false SMS_WORKER_ENABLED=false \
    VOICE_EXTERNAL_APPROVED=false WRITING_EXTERNAL_APPROVED=false WRITING_CLINICAL_ENABLED=false \
    WRITING_NONCLINICAL_ENABLED=false WRITING_PATIENT_DATA_APPROVED=false CALLBACK_EMAIL_APPROVED=false CALLBACK_SMS_APPROVED=false \
    STRIPE_PAYMENTS_ENABLED=false STRIPE_LIVE_PAYMENTS_ENABLED=false STRIPE_TAX_ENABLED=false DEV_CHECKOUT_ENABLED=false
EXPOSE 10000
USER node
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["/usr/local/bin/vivaderma-release-start"]
