set -euo pipefail
umask 077
export PGDATA=/var/lib/postgresql/data/cluster
s=/etc/secrets
[[ "$VD_HOST" =~ ^[a-z0-9][a-z0-9.-]+$ ]]
openssl verify -purpose sslserver -verify_hostname "$VD_HOST" -CAfile "$s/root.crt" "$s/server.crt" >/dev/null
openssl x509 -in "$s/server.crt" -checkend 86400 -noout >/dev/null
install -d -o postgres -g postgres -m700 /run/vd "$PGDATA"
for f in server.crt server.key; do install -o postgres -g postgres -m600 "$s/$f" "/run/vd/$f"; done
install -o postgres -g postgres -m600 "$s/backup.crt" /run/vd/backup.crt
if [[ ! -e "$PGDATA/PG_VERSION" ]]; then
  [[ "${VD_INITIALIZE:-no}" == empty-approved ]]
  gosu postgres initdb --auth-local=peer --auth-host=scram-sha-256 --data-checksums --encoding=UTF8 --locale=C.UTF-8 -D "$PGDATA" >/dev/null
fi
[[ $(cat "$PGDATA/PG_VERSION") == 17 ]]
exec gosu postgres postgres -D "$PGDATA" -c config_file=/opt/vd/pg.conf
