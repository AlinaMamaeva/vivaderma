#!/bin/bash
set -euo pipefail
node /srv/vivaderma/api/release-check.mjs
# Only the validated DNS hostname is substituted, without importing other environment values.
sed "s/__RENDER_HOST__/${RENDER_EXTERNAL_HOSTNAME}/g" /etc/nginx/vivaderma-render.conf > /tmp/vivaderma-render.conf
nginx -t -c /tmp/vivaderma-render.conf
node backend/dist/index.js &
backend=$!
nginx -c /tmp/vivaderma-render.conf -g 'daemon off;' &
edge=$!
shutdown() {
  trap '' TERM INT
  kill -QUIT "$edge" 2>/dev/null || true
  kill -TERM "$backend" 2>/dev/null || true
  wait "$edge" 2>/dev/null || true
  wait "$backend" 2>/dev/null || true
}
trap 'shutdown; exit 0' TERM INT
# Fail the service if either process exits before shutdown.
set +e
wait -n "$backend" "$edge"
set -e
shutdown
exit 1
