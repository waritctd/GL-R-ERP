#!/usr/bin/env bash
# Puts the database back to a chosen minute from a base backup and the WAL files after it.
# ⚠ It REPLACES the live database. See README.md "Point-in-time recovery" before running it.
#   ./pitr-restore.sh DIR                       replay every WAL file there is: the newest state
#   ./pitr-restore.sh DIR "2027-01-05 14:30"    stop at that minute, Bangkok time
# DIR holds what you downloaded from the bucket, all in one folder, still encrypted (.gpg) or already opened:
# one glr-base-*.tar.gz from base/, and from wal/ every file made after that base backup.
# WAL files still on this server (not uploaded yet) are used as well, and are never deleted here.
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
sql() { $COMPOSE exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -X -q -At -v ON_ERROR_STOP=1' 2>/dev/null | tr -d '\r'; }

# Everything down to the question below only checks. Nothing is stopped or changed before the answer.
[ $# = 1 ] || [ $# = 2 ] || die "usage: $0 DIR [\"YYYY-MM-DD HH:MM\"]"
dir="$(cd "$1" 2>/dev/null && pwd)" || die "$1 is not a folder"
shopt -s nullglob
bases=("$dir"/glr-base-*.tar.gz "$dir"/glr-base-*.tar.gz.gpg)
[ "${#bases[@]}" = 1 ] || die "$dir must hold exactly one glr-base-*.tar.gz (found ${#bases[@]})"
base_name="$(basename "${bases[0]}")"
[[ "$base_name" =~ ^glr-base-([0-9]{4})([0-9]{2})([0-9]{2})-([0-9]{2})([0-9]{2})([0-9]{2})\.tar\.gz ]] \
  || die "$base_name is not named like a base backup from backup.sh"
base_made="${BASH_REMATCH[1]}-${BASH_REMATCH[2]}-${BASH_REMATCH[3]} ${BASH_REMATCH[4]}:${BASH_REMATCH[5]}:${BASH_REMATCH[6]}"
target=""
if [ $# = 2 ]; then
  [[ "$2" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}\ [0-9]{2}:[0-9]{2}(:[0-9]{2})?$ ]] && TZ=Asia/Bangkok date -d "$2" > /dev/null 2>&1 \
    || die "the time must be a real one and look like 2027-01-05 14:30; nothing was changed"
  # A base backup can only be replayed forward. Its name holds when backup.sh started; it was finished a little
  # later, and the wait loop below catches a minute that falls in between.
  [ "$(TZ=Asia/Bangkok date -d "$2" +%s)" -gt "$(TZ=Asia/Bangkok date -d "$base_made" +%s)" ] \
    || die "$base_name was made at $base_made, after the minute you want. Download an older one from base/; nothing was changed"
  target="$2+07"   # Bangkok time; the database itself runs on UTC
fi

echo "This replaces the live database with: $base_name"
echo "replayed up to: ${target:-the last WAL file there is}"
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
    [ -n "$passphrase" ] || { read -r -s -p "Backup passphrase: " passphrase; echo; }
  fi
  printf %s "$passphrase" | gpg --batch --quiet --no-tty --pinentry-mode loopback --passphrase-fd 0 \
    --decrypt --output "$2" "$1" || die "could not open $(basename "$1"): wrong passphrase, or a damaged file; nothing was changed"
}
open_file "${bases[0]}" "$plain/base.tar.gz"
tar tzf "$plain/base.tar.gz" | grep -cx backup_label > /dev/null || die "$base_name is not a base backup; nothing was changed"
count=0
for f in "$dir"/*; do
  name="$(basename "${f%.gpg}")"
  [[ "$name" =~ ^[0-9A-F]{8}(\.history|[0-9A-F]{16}(\.[0-9A-F]{8}\.backup)?)$ ]] || continue
  open_file "$f" "$plain/wal/$name"; count=$((count + 1))
done
echo "pitr-restore: opened the base backup and $count downloaded WAL files"

# If the database still runs, make it finish its current WAL file, so the last minutes are in /wal-archive and can
# be replayed too. A database that is already down simply has none to add.
if [ "$(sql <<<"SELECT 1" || true)" = 1 ]; then
  sql <<<"SELECT pg_switch_wal();" > /dev/null || true
  for _ in $(seq 1 30); do
    left="$($COMPOSE exec -T db sh -c 'ls "$PGDATA/pg_wal/archive_status" | grep -c "\.ready$" || true' < /dev/null | tr -d '\r')"
    [ "$left" != 0 ] || break
    sleep 2
  done
fi

$COMPOSE stop backend > /dev/null 2>&1 || true
$COMPOSE stop db || die "could not stop the database"
# As root in a one-off container of the db service, so it writes to the same volumes the database uses.
$COMPOSE run --rm --no-deps -T -v "$plain:/restore:ro" -e TARGET="$target" --entrypoint sh db -c '
  set -e
  cd "$PGDATA"
  # The notes of earlier histories must survive, so that this recovery starts a history with a new number. Without
  # them a second recovery would reuse the number of the first, and their WAL files would overwrite each other in S3.
  rm -rf /tmp/keep && mkdir /tmp/keep
  for f in pg_wal/*.history; do [ ! -e "$f" ] || cp "$f" /tmp/keep/; done
  find . -mindepth 1 -delete
  tar xzf /restore/base.tar.gz -C .
  mkdir glr-restore-wal
  for f in /restore/wal/* /wal-archive/[0-9A-F]* /tmp/keep/*; do
    case "$f" in *.tmp) continue ;; esac
    [ ! -e "$f" ] || cp "$f" glr-restore-wal/
  done
  # /wal-archive itself is left alone: what waits there has not reached S3 yet, and ship-wal.sh still has to send it.
  touch recovery.signal
  {
    echo "restore_command = '\''cp $PGDATA/glr-restore-wal/%f %p'\''"
    # Stay on the history the base backup was made in. The default would follow the newest history there is, which
    # after an earlier recovery is the one being undone.
    echo "recovery_target_timeline = '\''current'\''"
    if [ -n "$TARGET" ]; then
      echo "recovery_target_time = '\''$TARGET'\''"
      echo "recovery_target_action = '\''promote'\''"
    fi
  } >> postgresql.auto.conf
  chown -R postgres:postgres .
  chmod 700 .
' < /dev/null || die "could not unpack the base backup; the database is stopped and EMPTY, run this again or restore a dump"

$COMPOSE up -d db || die "could not start the database"
echo "pitr-restore: replaying, this can take a few minutes"
give_up() { # $1 = what to tell the operator
  $COMPOSE stop db > /dev/null 2>&1 || true
  die "$1"
}
state=""; seen=""; idle=0
until [ "$state" = f ]; do
  sleep 5
  state="$(sql <<<"SELECT pg_is_in_recovery();" || true)"
  log="$($COMPOSE logs --tail 50 db 2>&1 || true)"
  if grep -q 'recovery ended before configured recovery target was reached' <<<"$log"; then
    give_up "the WAL files end before ${2:-the end}. Download the later files from wal/, or pick an earlier time, and run this again"
  elif grep -q 'requested recovery stop point is before consistent recovery point' <<<"$log"; then
    give_up "$base_name is newer than ${2:-the minute asked for}. Download an older base backup from base/ and run this again"
  elif grep -q 'invalid value for parameter' <<<"$log"; then
    give_up "the database refused the time ${2:-given}. Run this again with another one"
  fi
  # No fixed time limit: a long replay is not a failed one. Give up only after 10 minutes without any progress.
  now_at="$(sql <<<"SELECT pg_last_wal_replay_lsn();" || true)"
  if [ -n "$now_at" ] && [ "$now_at" != "$seen" ]; then seen="$now_at"; idle=0; else idle=$((idle + 1)); fi
  if [ "$idle" -ge 120 ]; then
    $COMPOSE logs --tail 30 db >&2 || true
    die "no progress for 10 minutes; the database's last log lines are above. It is left as it is: if it finishes later, clear the replay settings by hand (README.md, Point-in-time recovery)"
  fi
done

# Remove what was only for this replay, so the next restart is an ordinary one.
sql <<<"ALTER SYSTEM RESET restore_command; ALTER SYSTEM RESET recovery_target_timeline; ALTER SYSTEM RESET recovery_target_time; ALTER SYSTEM RESET recovery_target_action; SELECT pg_reload_conf();" > /dev/null \
  || die "the database is back, but could not clear the replay settings (README.md, Point-in-time recovery)"
$COMPOSE exec -T db sh -c 'rm -rf "$PGDATA/glr-restore-wal"' < /dev/null || true
echo "pitr-restore: the database is back and accepts writes again."
echo "Next: look at the data, then start the portal with: docker compose start backend"
echo "Then run ./backup.sh, so the next recovery has a base backup on the new history."
