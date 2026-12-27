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
RUN npm run build && npm run backend:build && npm run release:package -- /release
COPY deploy/staff-audit.sql deploy/staff-acceptance.mjs deploy/probe-*.mjs ./deploy/
FROM base AS check
WORKDIR /check
COPY --from=build --chown=node:node /build/node_modules ./node_modules
COPY --from=build --chown=node:node /build/backend/prisma ./backend/prisma
COPY --from=build --chown=node:node /build/backend/prisma.config.ts ./backend/
COPY --from=build --chown=node:node /release/api/backend ./backend
COPY --from=build --chown=node:node /release/api/package.json ./
COPY --from=build --chown=node:node /release/web ./dist
COPY --from=build --chown=node:node /build/deploy ./deploy
USER node
CMD ["node","deploy/probe-controller.mjs"]
