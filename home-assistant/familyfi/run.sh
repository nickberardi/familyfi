#!/bin/sh
# Starts FamilyFi's own PostgreSQL, then FamilyFi, and stops the database after FamilyFi stops.
# Everything kept lives under /data, the app's storage, which Home Assistant backs up.
set -eu

PG_BIN=/usr/lib/postgresql/18/bin
PG_DATA=/data/postgres
DUMP=/data/familyfi-database.dump
PASSWORD_FILE=/data/postgres-password

mkdir -p /data/familyfi
chown -R familyfi:familyfi /data/familyfi

if [ ! -s "$PASSWORD_FILE" ]; then
  (umask 077 && head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' > "$PASSWORD_FILE")
fi
POSTGRES_PASSWORD="$(cat "$PASSWORD_FILE")"
export POSTGRES_PASSWORD

as_postgres() { gosu postgres "$@"; }

# Written only once the database is created and any restore has finished: a start interrupted
# before then (or a failed restore) begins again from scratch, so the backup's dump is never
# mistaken for applied, and never overwritten by a half-restored database's dump.
READY="$PG_DATA/familyfi-ready"
app=""
stop_database() { as_postgres "$PG_BIN/pg_ctl" -D "$PG_DATA" -m fast -w stop >/dev/null 2>&1 || true; }
on_signal() {
  if [ -n "$app" ]; then
    kill -TERM "$app" 2>/dev/null || true
  else
    stop_database
    exit 143
  fi
}
trap on_signal TERM INT

fresh=0
if [ ! -f "$READY" ]; then
  fresh=1
  rm -rf "$PG_DATA"
  mkdir -p "$PG_DATA"
  chown postgres:postgres "$PG_DATA"
  chmod 700 "$PG_DATA"
  pwfile="$(mktemp)"
  printf '%s' "$POSTGRES_PASSWORD" > "$pwfile"
  chown postgres "$pwfile"
  as_postgres "$PG_BIN/initdb" -D "$PG_DATA" -U familyfi --pwfile="$pwfile" --auth=scram-sha-256 --encoding=UTF8 >/dev/null
  rm -f "$pwfile"
fi

# Loopback only: FamilyFi is the database's one client.
as_postgres "$PG_BIN/pg_ctl" -D "$PG_DATA" -w -t 120 -o "-c listen_addresses=127.0.0.1 -c port=5432 -c unix_socket_directories=/tmp" start


export PGPASSWORD="$POSTGRES_PASSWORD"
if [ "$fresh" = 1 ]; then
  as_postgres "$PG_BIN/createdb" -h 127.0.0.1 -U familyfi familyfi
  # A restored backup brings its dump and leaves the live files out: start from the dump.
  if [ -s "$DUMP" ]; then
    echo "Restoring FamilyFi's database from the backup's dump"
    if ! "$PG_BIN/pg_restore" -h 127.0.0.1 -U familyfi -d familyfi --no-owner --exit-on-error "$DUMP"; then
      echo "Restoring FamilyFi's database failed; the backup's dump is kept, and the next start tries again" >&2
      stop_database
      exit 1
    fi
  fi
  touch "$READY"
fi
unset PGPASSWORD

# FamilyFi's own entrypoint prepares its data, applies migrations and serves the web app.
/app/docker-entrypoint.sh &
app=$!
status=0
wait "$app" || status=$?
# A signal interrupts the first wait; wait again for FamilyFi to finish stopping.
if kill -0 "$app" 2>/dev/null; then wait "$app" || status=$?; fi
stop_database
exit "$status"
