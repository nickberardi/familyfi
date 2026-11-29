#!/bin/sh
# Home Assistant runs this before each backup of the app: a consistent dump of FamilyFi's database,
# which the backup keeps in place of the live files it leaves out.
set -eu
umask 077
DUMP=/data/familyfi-database.dump
PGPASSWORD="$(cat /data/postgres-password)"
export PGPASSWORD
/usr/lib/postgresql/18/bin/pg_dump -h 127.0.0.1 -U familyfi -d familyfi --format=custom --file="$DUMP.partial"
mv "$DUMP.partial" "$DUMP"
