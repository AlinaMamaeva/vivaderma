#!/bin/bash
# Run inside private service as postgres. Destination is the operator's encrypted stdout stream.
set -euo pipefail
pg_dump --no-owner --no-acl -Fc vd_staff | openssl cms -encrypt -binary -outform DER -aes-256-gcm -recip /run/vd/backup.crt -keyopt rsa_padding_mode:oaep -keyopt rsa_oaep_md:sha256
