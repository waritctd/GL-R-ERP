#!/usr/bin/env bash
# Moves the database's finished WAL files to AWS S3, encrypted, so the database can be put back to any minute
# of the last days and not only to last night's dump. Runs from cron every minute. See README.md
# "Point-in-time recovery".
# Postgres copies each finished 16 MB WAL file to /wal-archive inside the db container (archive_command in
# docker-compose.yml). This script takes them out oldest first, encrypts each one here, uploads it as
# wal/<name>.gpg and only then deletes it from the container. A file that could not be uploaded stays for the
# next run. It ends by telling AWS how many files are still waiting (WalBehind).
#   ENV_FILE     where GLR_AWS_BACKUP_BUCKET and GLR_BACKUP_PASSPHRASE are (default .env next to this script)
#   STAGING_DIR  holds one file while it is encrypted, always emptied (default ~/.glr-wal-staging)
#   MAX_FILES    most files to send in one run; the next run takes the rest (default 30)
#   COMPOSE      docker compose on this stack (overridable for tests)
#   UPLOAD_CMD   gets a file and an object key, puts the file in the bucket (overridable for tests)
#   METRIC_CMD   gets the number of files still waiting (overridable for tests)
set -euo pipefail
umask 077

here="$(cd "$(dirname "$0")" && pwd)"
. "$here/settings.sh"
STAGING_DIR="${STAGING_DIR:-$HOME/.glr-wal-staging}"
MAX_FILES="${MAX_FILES:-30}"
COMPOSE="${COMPOSE:-docker compose --project-directory $here}"
UPLOAD_CMD="${UPLOAD_CMD:-$here/ship-events.sh --upload}"
METRIC_CMD="${METRIC_CMD:-$here/ship-events.sh --metric WalBehind}"

die() { echo "ship-wal: $(date '+%F %T') $*" >&2; exit 1; }

bucket="$(setting GLR_AWS_BACKUP_BUCKET)"
passphrase="$(setting GLR_BACKUP_PASSPHRASE)"
[ -n "$bucket" ] || exit 0   # no S3 copy set up
[[ "$passphrase" =~ ^[A-Za-z0-9+/=._-]{20,}$ ]] || die "GLR_BACKUP_PASSPHRASE is missing or malformed in $ENV_FILE; see backup.sh"

# One question to the container: the files waiting in /wal-archive, a line of dashes, then how many more Postgres
# itself has not managed to copy there yet. A database that does not archive has neither and answers 0.
# Never on this script's own input: docker would swallow the list of files the loop below reads.
in_db() { timeout 60 $COMPOSE exec -T db "$@" < /dev/null; }
waiting() {
  in_db sh -c 'ls -1 /wal-archive 2>/dev/null | grep -v "\.tmp$" | sort; echo ---
               ls -1 "$PGDATA/pg_wal/archive_status" 2>/dev/null | grep -c "\.ready$" || true' | tr -d '\r'
}
listing="$(waiting)" || die "cannot ask the db container what is waiting"
files="$(sed '/^---$/,$d' <<<"$listing")"
report() { # $1 = files still waiting
  sh -c "$METRIC_CMD $1" || echo "ship-wal: $(date '+%F %T') could not tell AWS that $1 files are waiting" >&2
}
not_copied="$(tail -1 <<<"$listing")"
[[ "$not_copied" =~ ^[0-9]+$ ]] || die "unexpected answer from the db container"
if [ -z "$files" ]; then report "$not_copied"; exit 0; fi

mkdir -p "$STAGING_DIR" || die "cannot create $STAGING_DIR"
find "$STAGING_DIR" -mindepth 1 -maxdepth 1 -name 'run.*' -mmin +60 -exec rm -rf {} + || true   # left by a killed run
staging="$(mktemp -d "$STAGING_DIR/run.XXXXXX")" || die "cannot write to $STAGING_DIR"
trap 'rm -rf "$staging"' EXIT

sent=0; problem=""
while IFS= read -r name; do
  [ "$sent" -lt "$MAX_FILES" ] || break
  # A WAL file, or the small .history and .backup notes Postgres archives beside them. The name goes into a shell
  # command and an object key, so anything else stops the run.
  [[ "$name" =~ ^[0-9A-F]{8}(\.history|[0-9A-F]{16}(\.[0-9A-F]{8}\.backup)?)$ ]] \
    || { problem="unexpected file in /wal-archive: $name"; break; }
  in_db cat "/wal-archive/$name" > "$staging/$name" || { problem="cannot read $name from the db container"; break; }
  if [[ "$name" =~ ^[0-9A-F]{24}$ ]] && [ "$(wc -c < "$staging/$name")" -ne 16777216 ]; then
    problem="$name is not 16 MB, so it is damaged; see README.md Point-in-time recovery"; break
  fi
  # Compressed here, unlike the backups: the unused end of a WAL file is zeros.
  printf %s "$passphrase" | gpg --batch --quiet --no-tty --pinentry-mode loopback --passphrase-fd 0 \
    --symmetric --cipher-algo AES256 --s2k-count 65011712 --compress-algo zlib \
    --output "$staging/$name.gpg" "$staging/$name" || { problem="could not encrypt $name"; break; }
  rm -f "$staging/$name"
  sh -c "$UPLOAD_CMD \"\$@\"" upload "$staging/$name.gpg" "wal/$name.gpg" || { problem="could not upload $name"; break; }
  rm -f "$staging/$name.gpg"
  # Only now: until the upload has succeeded, the container holds the only copy.
  in_db rm -f "/wal-archive/$name" || { problem="uploaded $name but could not delete it from the db container"; break; }
  sent=$((sent + 1))
done <<<"$files"

[ "$sent" = 0 ] || echo "ship-wal: $(date '+%F %T') sent $sent WAL files"
# Counted again after the sending, so a run that caught up reports 0.
if listing="$(waiting)" && [[ "$(tail -1 <<<"$listing")" =~ ^[0-9]+$ ]]; then
  report $(( $(sed '/^---$/,$d' <<<"$listing" | grep -c . || true) + $(tail -1 <<<"$listing") ))
fi
[ -z "$problem" ] || die "$problem"
