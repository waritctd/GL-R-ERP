#!/usr/bin/env bash
# Puts the database back to a chosen minute from a base backup and the WAL files after it.
# ⚠ It REPLACES the live database. See README.md "Point-in-time recovery" before running it.
#   ./pitr-restore.sh DIR                       replay every WAL file in DIR: the newest state S3 holds
#   ./pitr-restore.sh DIR "2027-01-05 14:30"    stop at that minute, Bangkok time
# DIR holds what you downloaded from the bucket, all in one folder, still encrypted (.gpg) or already opened:
# one glr-base-*.tar.gz from base/, and from wal/ every file made after that base backup.
# It stops the backend and leaves it stopped, so you can look at the result before anyone works on it.
#   ENV_FILE  where GLR_BACKUP_PASSPHRASE is (default .env next to this script); without it the script asks
#   CONFIRM   set to "restore" to skip the question (for tests)
#   COMPOSE   docker compose on this stack (overridable for tests)
set -euo pipefail
umask 077

here="$(cd "$(dirname "$0")" && pwd)"
. "$here/settings.sh"
COMPOSE="${COMPOSE:-docker compose --project-directory $here}"

die() { echo "pitr-restore: $*" >&2; exit 1; }

[ $# = 1 ] || [ $# = 2 ] || die "usage: $0 DIR [\"YYYY-MM-DD HH:MM\"]"
dir="$(cd "$1" 2>/dev/null && pwd)" || die "$1 is not a folder"
target=""
if [ $# = 2 ]; then
  [[ "$2" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}\ [0-9]{2}:[0-9]{2}(:[0-9]{2})?$ ]] || die "the time must look like 2027-01-05 14:30"
  target="$2+07"   # Bangkok time; the database itself runs on UTC
fi

shopt -s nullglob
bases=("$dir"/glr-base-*.tar.gz "$dir"/glr-base-*.tar.gz.gpg)
[ "${#bases[@]}" = 1 ] || die "$dir must hold exactly one glr-base-*.tar.gz (found ${#bases[@]})"

echo "This replaces the live database with: $(basename "${bases[0]}")"
echo "replayed up to: ${target:-the last WAL file in $dir}"
if [ "${CONFIRM:-}" != restore ]; then
  read -r -p "Everything written after that moment is lost. Type restore to go on: " answer
  [ "$answer" = restore ] || die "stopped, nothing was changed"
fi

# Opened copies go in their own folder inside DIR and are deleted at the end: they are the whole database, readable.
plain="$dir/.opened"
rm -rf "$plain"; mkdir -p "$plain/wal"
trap 'rm -rf "$plain"' EXIT
passphrase=""
open_file() { # $1 = file in DIR, $2 = where the opened copy goes
  if [[ "$1" != *.gpg ]]; then cp "$1" "$2"; return; fi
  if [ -z "$passphrase" ]; then
    passphrase="$(setting GLR_BACKUP_PASSPHRASE)"
    [ -n "$passphrase" ] || read -r -s -p "Backup passphrase: " passphrase
    echo
  fi
  printf %s "$passphrase" | gpg --batch --quiet --no-tty --pinentry-mode loopback --passphrase-fd 0 \
    --decrypt --output "$2" "$1" || die "could not open $(basename "$1"): wrong passphrase, or a damaged file"
}
open_file "${bases[0]}" "$plain/base.tar.gz"
tar tzf "$plain/base.tar.gz" | grep -cx backup_label > /dev/null || die "$(basename "${bases[0]}") is not a base backup"
count=0
for f in "$dir"/*; do
  name="$(basename "${f%.gpg}")"
  [[ "$name" =~ ^[0-9A-F]{8}(\.history|[0-9A-F]{16}(\.[0-9A-F]{8}\.backup)?)$ ]] || continue
  open_file "$f" "$plain/wal/$name"; count=$((count + 1))
done
echo "pitr-restore: opened the base backup and $count WAL files"
[ "$count" -gt 0 ] || [ -z "$target" ] || die "a time was given but $dir holds no WAL files to replay"

$COMPOSE stop backend > /dev/null 2>&1 || true
$COMPOSE stop db || die "could not stop the database"
# As root in a one-off container of the db service, so it writes to the same volumes the database uses.
$COMPOSE run --rm --no-deps -T -v "$plain:/restore:ro" -e TARGET="$target" --entrypoint sh db -c '
  set -e
  cd "$PGDATA"
  find . -mindepth 1 -delete
  tar xzf /restore/base.tar.gz -C .
  mkdir glr-restore-wal
  for f in /restore/wal/*; do [ ! -e "$f" ] || cp "$f" glr-restore-wal/; done
  # WAL files of the old history that were still waiting for ship-wal.sh do not belong to the new one.
  find /wal-archive -mindepth 1 -delete
  touch recovery.signal
  {
    echo "restore_command = '\''cp $PGDATA/glr-restore-wal/%f %p'\''"
    if [ -n "$TARGET" ]; then
      echo "recovery_target_time = '\''$TARGET'\''"
      echo "recovery_target_action = '\''promote'\''"
    fi
  } >> postgresql.auto.conf
  chown -R postgres:postgres . /wal-archive
  chmod 700 .
' || die "could not unpack the base backup; the database is stopped and EMPTY, run this again or restore a dump"

$COMPOSE up -d db || die "could not start the database"
sql() { $COMPOSE exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -X -q -At -v ON_ERROR_STOP=1' 2>/dev/null; }
echo "pitr-restore: replaying, this can take a few minutes"
state=""
for _ in $(seq 1 180); do
  state="$(sql <<<"SELECT pg_is_in_recovery();" | tr -d '\r' || true)"
  [ "$state" != f ] || break
  if $COMPOSE logs --tail 50 db 2>&1 | grep -q 'recovery ended before configured recovery target was reached'; then
    $COMPOSE stop db > /dev/null 2>&1 || true
    die "the WAL files in $dir end before $2. Download the later files from wal/, or pick an earlier time, and run this again"
  fi
  sleep 5
done
if [ "$state" != f ]; then
  $COMPOSE logs --tail 30 db >&2 || true
  die "the database did not finish replaying in 15 minutes; its last log lines are above"
fi

# Remove what was only for this replay, so the next restart is an ordinary one.
sql <<<"ALTER SYSTEM RESET restore_command; ALTER SYSTEM RESET recovery_target_time; ALTER SYSTEM RESET recovery_target_action; SELECT pg_reload_conf();" > /dev/null \
  || die "the database is back, but could not clear the replay settings"
$COMPOSE exec -T db sh -c 'rm -rf "$PGDATA/glr-restore-wal"' || true
echo "pitr-restore: the database is back, as of $(sql <<<"SELECT to_char(now() AT TIME ZONE 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI')" | tr -d '\r') it accepts writes again."
echo "Next: look at the data, then start the portal with: docker compose start backend"
echo "Then run ./backup.sh, so the next recovery has a base backup on the new history."
