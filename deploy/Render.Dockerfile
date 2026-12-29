# syntax=docker/dockerfile:1
# Official Node 24 LTS manifest verified for linux/amd64 and linux/arm64.
FROM node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS base
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates openssl && rm -rf /var/lib/apt/lists/*
RUN test "$(node --version)" = v24.24.0 && test "$(npm --version)" = 11.21.3

FROM base AS dependencies
WORKDIR /build
COPY package.json package-lock.json ./
RUN npm ci --include=dev

FROM dependencies AS build
COPY backend/prisma.config.ts backend/prisma.config.ts
COPY backend/prisma backend/prisma
COPY index.html tsconfig.json vite.config.ts ./
COPY src src
COPY public public
COPY backend/tsconfig.json backend/tsconfig.json
COPY backend/src backend/src
COPY scripts/package-release.mjs scripts/package-release.mjs
RUN VITE_PRIVACY_POLICY_URL=https://vivadermaclinic.com/privacy-policy VITE_TERMS_URL=https://vivadermaclinic.com/terms-and-conditions npm run build && npm run backend:build \
    && npm run release:package -- /release \
    && cp backend/dist/start-staff.js /release/api/backend/dist/ \
    && cd /release/api && npm pkg set scripts.start="node start-portal.mjs" \
    && npm ci --omit=dev && test ! -e node_modules/.bin/prisma

FROM base AS portal
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
WORKDIR /srv/portal
COPY --from=build /release/api/ ./
COPY --from=build /release/web/index.html /release/web/favicon.ico ./dist/
COPY --from=build /release/web/assets ./dist/assets
COPY deploy/store-admin-audit.sql deploy/care-audit.sql deploy/booking-audit.sql deploy/staff-audit.sql deploy/start-portal.mjs ./
ENV NODE_ENV=production STAFF_PORTAL_ONLY=true PUBLIC_RELEASE_ONLY=false PRIVATE_PHOTO_WRITES=paused AUTH_COOKIE_SECURE=true BACKEND_HOST=0.0.0.0
RUN chmod -R a+rX /srv/portal
USER node
CMD ["node","start-portal.mjs"]
