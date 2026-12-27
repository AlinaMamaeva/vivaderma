FROM node:24.24.0-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS operator
WORKDIR /opt/operator
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --include=dev --ignore-scripts && node node_modules/@prisma/engines/scripts/postinstall.js
COPY backend/prisma ./backend/prisma
COPY deploy/private-pg/booking.sql deploy/private-pg/emergency.sql deploy/private-pg/upgrade.sh deploy/private-pg/operator.sql deploy/private-pg/grants.sql deploy/private-pg/migrate.sh deploy/private-pg/prisma.config.mjs ./
RUN test "$(find backend/prisma/migrations -name migration.sql | wc -l)" -eq 24 && chmod -R a+rX backend && chmod 644 *.sql *.sh *.mjs package*.json && test -x node_modules/.bin/prisma
FROM postgres:17.12@sha256:1b1eb5b6a5814539681da4115da7c68dba070af277f94e0a771b05d3b2ff4b3a
COPY --from=operator /usr/local/bin/node /usr/local/bin/node
COPY --from=operator /opt/operator /opt/operator
COPY --chmod=0644 deploy/private-pg/backup.sh deploy/private-pg/entry.sh deploy/private-pg/hba.conf deploy/private-pg/pg.conf /opt/vd/
RUN chmod 0755 /opt/vd /opt/operator && gosu postgres test -r /opt/vd/pg.conf
ENTRYPOINT ["/bin/bash","/opt/vd/entry.sh"]
