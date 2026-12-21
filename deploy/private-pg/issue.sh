#!/bin/bash
set -euo pipefail
umask 077
# Offline operator only. Use a new output directory for each issuance.
ca=$1; dest=$2; host=$3
[[ "$host" =~ ^[a-z0-9][a-z0-9.-]+$ ]]
mkdir -m700 "$dest"
openssl req -new -newkey rsa:3072 -noenc -keyout "$dest/server.key" -out "$dest/server.csr" -subj "/CN=$host" 2>/dev/null
printf 'subjectAltName=DNS:%s\nextendedKeyUsage=serverAuth\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\n' "$host" > "$dest/extensions"
openssl x509 -req -in "$dest/server.csr" -CA "$ca/root.crt" -CAkey "$ca/root.key" -set_serial "0x$(openssl rand -hex 16)" -days 90 -sha256 -extfile "$dest/extensions" -out "$dest/server.crt"
cp "$ca/root.crt" "$dest/"
openssl verify -purpose sslserver -verify_hostname "$host" -CAfile "$dest/root.crt" "$dest/server.crt"
