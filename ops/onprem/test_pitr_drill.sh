#!/usr/bin/env bash
# A real point-in-time recovery, end to end, on a throwaway copy of the db service. Needs Docker and gpg, so it
# runs in CI (.github/workflows/ops-ci.yml), not on the production server. Run: bash ops/onprem/test_pitr_drill.sh
# Real: Postgres from docker-compose.yml with its archive settings, backup.sh's base backup, ship-wal.sh,
# pitr-restore.sh and the encryption. Fake: only the upload, which puts files in a folder instead of S3.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
command -v docker > /dev/null && docker compose version > /dev/null 2>&1 || { echo "SKIP: no docker compose here"; exit 0; }

work="$(mktemp -d "${TMPDIR:-/tmp}/glr-pitr-drill.XXXXXX")"
stack="$work/glrdrill"   # the folder name is the compose project name, so nothing here can touch another stack
mkdir "$stack" "$work/bucket" "$work/staging" "$work/empty" "$work/download"
cp "$here"/docker-compose.yml "$here"/nginx.conf "$here"/*.sh "$stack/"
printf '%s\n' DB_PASSWORD=drill GLR_IMAGE_TAG=none TUNNEL_TOKEN=none \
  GLR_AWS_BACKUP_BUCKET=drill GLR_BACKUP_PASSPHRASE=drill-only-passphrase-0123456789 > "$stack/.env"
c="docker compose --project-directory $stack"
cleanup() { $c down -v > /dev/null 2>&1 || true; rm -rf "$work"; }
trap cleanup EXIT

cat > "$work/upload" <<'EOF'
#!/usr/bin/env bash
[ ! -e "$(dirname "$0")/refuse" ] || exit 1
bucket="$(dirname "$0")/bucket"; mkdir -p "$bucket/$(dirname "$2")" && cp "$1" "$bucket/$2"
EOF
printf '#!/usr/bin/env bash\necho "$1" >> "$(dirname "$0")/waiting"\n' > "$work/metric"

step() { echo "== $*"; }
fail() { echo "FAIL: $*" >&2; $c logs --tail 40 db >&2 || true; exit 1; }
q() { $c exec -T db psql -U postgres -d hris -X -q -At -v ON_ERROR_STOP=1 -c "$1" | tr -d '\r'; }
ship_wal() {
  env STAGING_DIR="$work/staging" UPLOAD_CMD="bash '$work/upload'" METRIC_CMD="bash '$work/metric'" bash "$stack/ship-wal.sh"
}
ship_until_empty() { # the archiver works in the background, so give it a moment
  local i
  for i in $(seq 1 30); do
    ship_wal || return 1
    [ "$(tail -1 "$work/waiting")" != 0 ] || return 0
    sleep 1
  done
  return 1
}

step "start the database with the archive settings from docker-compose.yml"
$c up -d --wait db
[ "$(q 'SHOW archive_mode')" = on ] || fail "archive_mode is not on"
q "CREATE TABLE drill (v text); INSERT INTO drill VALUES ('before the base backup');"

step "backup.sh takes the base backup"
env BACKUP_DIR= STAGING_DIR="$work/staging" STAGING_MIN_FREE_MB=1 MONTHLY_MARK="$work/month" \
  UPLOADS_CMD="tar czf - -C '$work/empty' ." UPLOAD_CMD="bash '$work/upload'" BACKUP_OK_CMD=true bash "$stack/backup.sh"
ls "$work"/bucket/base/glr-base-*.tar.gz.gpg > /dev/null || fail "no base backup was uploaded"

step "work after the base backup, then a mistake"
q "INSERT INTO drill VALUES ('kept');"
sleep 2
moment="$(q "SELECT to_char(now() AT TIME ZONE 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI:SS')")"
sleep 2
# Two commands on purpose: in one they would be one transaction, and the mistake would be committed in the NEXT
# WAL file. Replaying to a moment needs a WAL file that reaches past it.
q "INSERT INTO drill VALUES ('the mistake');"
q "SELECT pg_switch_wal();" > /dev/null

step "a failed upload leaves the WAL file where it is and reports it as waiting"
sleep 3; touch "$work/refuse"
! ship_wal 2> /dev/null || fail "ship-wal.sh succeeded although the upload was refused"
[ "$(tail -1 "$work/waiting")" -ge 1 ] || fail "a refused upload was not reported as waiting"
rm "$work/refuse"

step "ship-wal.sh moves the WAL files out, encrypted"
ship_until_empty || fail "WAL files are still waiting"
ls "$work"/bucket/wal/*.gpg > /dev/null || fail "no WAL file was uploaded"
# 16 MB each before; a file cut short by pg_switch_wal is mostly zeros and must shrink to a fraction of that.
[ -n "$(find "$work/bucket/wal" -name '*.gpg' -size -2000k)" ] || fail "no WAL file got smaller than 2 MB"
[ -z "$($c exec -T db ls /wal-archive | tr -d '\r')" ] || fail "/wal-archive still holds files after the upload"

step "pitr-restore.sh puts the database back to $moment"
cp "$work"/bucket/base/*.gpg "$work"/bucket/wal/*.gpg "$work/download/"
CONFIRM=restore bash "$stack/pitr-restore.sh" "$work/download" "$moment"
[ "$(q "SELECT string_agg(v, ', ' ORDER BY v) FROM drill")" = "before the base backup, kept" ] \
  || fail "expected the two rows from before $moment, got: $(q 'SELECT string_agg(v, $$, $$ ORDER BY v) FROM drill')"
[ "$(q 'SELECT pg_is_in_recovery()')" = f ] || fail "the database is still read only"
[ ! -e "$work/download/.opened" ] || fail "the opened, unencrypted copies were left behind"

step "archiving goes on afterwards, on the new history"
q "INSERT INTO drill VALUES ('after the recovery');"
q "SELECT pg_switch_wal();" > /dev/null
sleep 3
ship_until_empty || fail "WAL files are still waiting after the recovery"
ls "$work"/bucket/wal/00000002*.gpg > /dev/null || fail "no WAL file of the new history was uploaded"

step "a second recovery, to the same moment, uses WAL still on the server and starts a third history"
# Nothing new is downloaded: the folder still holds only the first history, as it would for someone trying again.
CONFIRM=restore bash "$stack/pitr-restore.sh" "$work/download" "$moment"
[ "$(q "SELECT string_agg(v, ', ' ORDER BY v) FROM drill")" = "before the base backup, kept" ] \
  || fail "the second recovery gave: $(q 'SELECT string_agg(v, $$, $$ ORDER BY v) FROM drill')"
q "INSERT INTO drill VALUES ('after the second recovery');"
q "SELECT pg_switch_wal();" > /dev/null
sleep 3
ship_until_empty || fail "WAL files are still waiting after the second recovery"
ls "$work"/bucket/wal/00000003*.gpg > /dev/null || fail "the second recovery did not start a history of its own"

step "a time that is not real, or before the base backup, is refused before anything is touched"
! CONFIRM=restore bash "$stack/pitr-restore.sh" "$work/download" "2027-02-30 25:61" 2> /dev/null || fail "an impossible time was accepted"
! CONFIRM=restore bash "$stack/pitr-restore.sh" "$work/download" "2020-01-01 00:00" 2> /dev/null || fail "a time before the base backup was accepted"
[ "$(q "SELECT count(*) FROM drill")" = 3 ] || fail "a refused recovery changed the database"

echo "ALL PASSED"
