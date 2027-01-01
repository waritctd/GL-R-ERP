#!/usr/bin/env bash
# Nightly backup of the on-prem stack: a pg_dump of the db container plus a tar of the uploads volume
# (attachments stored on disk). It goes to the SMB share and, encrypted, to AWS S3. Each destination makes its
# own copy from the running stack, so one that is down cannot stop the other. See README.md "Backups".
# S3 is on when GLR_AWS_BACKUP_BUCKET is set in .env; GLR_BACKUP_PASSPHRASE encrypts that copy. S3 also gets a base
# backup (what point-in-time recovery starts from), the server's settings, and once a month a copy kept for years.
#   BACKUP_DIR     where backups go (default /mnt/glr-backup; must be a mountpoint unless REQUIRE_MOUNT=0);
#                  set but empty = no share, S3 only
#   KEEP_DAYS      prune backups on the share older than this, only after both files were saved there (default 30)
#   STAGING_DIR    holds the S3 copy until it is uploaded, always emptied (default ~/.glr-backup-staging)
#   STAGING_MIN_FREE_MB  no S3 copy when that disk has less free: Postgres lives on it too (default 5120)
#   DUMP_CMD       writes a custom-format dump to stdout (overridable for tests)
#   VERIFY_CMD     reads a dump on stdin, fails if it is unreadable (overridable for tests)
#   UPLOADS_CMD    writes a .tgz of /app/uploads (backend container) to stdout (overridable for tests)
#   BASE_CMD       writes a gzipped tar base backup of the whole database server to stdout (overridable for tests)
#   SETTINGS_CMD   writes a .tgz of .env and private/ to stdout (overridable for tests)
#   MONTHLY_MARK   file that names the last month whose long-term copy is in S3 (default ~/.glr-backup-monthly)
#   UPLOAD_CMD     gets a file and an object key, puts the file in the bucket (overridable for tests)
#   BACKUP_OK_CMD  tells AWS the backup worked (overridable for tests; does nothing while the AWS keys are unset)
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
. "$here/settings.sh"
BACKUP_DIR="${BACKUP_DIR-/mnt/glr-backup}"
KEEP_DAYS="${KEEP_DAYS:-30}"
REQUIRE_MOUNT="${REQUIRE_MOUNT:-1}"
STAGING_DIR="${STAGING_DIR:-$HOME/.glr-backup-staging}"
STAGING_MIN_FREE_MB="${STAGING_MIN_FREE_MB:-5120}"
compose="docker compose --project-directory $here"
DUMP_CMD="${DUMP_CMD:-$compose exec -T db sh -c 'pg_dump -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -Fc'}"
VERIFY_CMD="${VERIFY_CMD:-$compose exec -T db pg_restore -l}"
# Through the running stack, not `docker run -v <volume>`: a mistyped volume name would be created
# empty and "back up" nothing successfully.
UPLOADS_CMD="${UPLOADS_CMD:-$compose exec -T backend tar czf - -C /app/uploads .}"
# The WAL the backup needs is fetched into the same tar, so it can be restored on its own as well.
BASE_CMD="${BASE_CMD:-$compose exec -T db sh -c 'pg_basebackup -U \"\$POSTGRES_USER\" -D - -Ft -X fetch -z --checkpoint=fast'}"
SETTINGS_CMD="${SETTINGS_CMD:-cd '$here' && tar czf - .env \$([ ! -d private ] || echo private)}"
MONTHLY_MARK="${MONTHLY_MARK:-$HOME/.glr-backup-monthly}"
UPLOAD_CMD="${UPLOAD_CMD:-$here/ship-events.sh --upload}"
BACKUP_OK_CMD="${BACKUP_OK_CMD:-$here/ship-events.sh --metric BackupOk}"

bucket="$(setting GLR_AWS_BACKUP_BUCKET)"
passphrase="$(setting GLR_BACKUP_PASSPHRASE)"
if [ -z "$BACKUP_DIR" ] && [ -z "$bucket" ]; then
  echo "backup: nowhere to write: BACKUP_DIR is empty and GLR_AWS_BACKUP_BUCKET is not set" >&2; exit 1
fi

ts="$(date +%Y%m%d-%H%M%S)"
dump="$BACKUP_DIR/glr-$ts.dump"
tgz="$BACKUP_DIR/glr-uploads-$ts.tgz"

# The two copy_to_ functions have ( ) bodies, so die and the cleanup trap end only that destination. They run as an
# `if` condition, where set -e does nothing: every step needs its own `|| die`.
die() { echo "backup: the copy to $destination failed: $*" >&2; exit 1; }

make_dump() { # $1 = file to write
  sh -c "$DUMP_CMD" > "$1" || die "dump failed"
  [ -s "$1" ] || die "dump is empty"
  sh -c "$VERIFY_CMD" < "$1" > /dev/null || die "dump failed verification (pg_restore -l)"
}
make_uploads() { # $1 = file to write
  sh -c "$UPLOADS_CMD" > "$1" || die "uploads archive failed"
  tar tzf "$1" > /dev/null || die "uploads archive is unreadable"
}
make_base() { # $1 = file to write
  sh -c "$BASE_CMD" > "$1" || die "base backup failed"
  # grep -c reads to the end; grep -q would close the pipe early and make tar fail.
  tar tzf "$1" | grep -cx backup_label > /dev/null || die "base backup is unreadable or incomplete"
}
make_settings() { # $1 = file to write
  sh -c "$SETTINGS_CMD" > "$1" || die "settings archive failed"
  tar tzf "$1" > /dev/null || die "settings archive is unreadable"
}

copy_to_share() (
  destination="the share"
  [ -d "$BACKUP_DIR" ] && [ -w "$BACKUP_DIR" ] || die "$BACKUP_DIR is not a writable directory"
  if [ "$REQUIRE_MOUNT" = 1 ]; then
    mountpoint -q "$BACKUP_DIR" || die "$BACKUP_DIR is not mounted (is the SMB share up?)"
  fi
  dump_tmp="$BACKUP_DIR/.glr-$ts.dump.partial"
  tgz_tmp="$BACKUP_DIR/.glr-uploads-$ts.tgz.partial"
  trap 'rm -f "$dump_tmp" "$tgz_tmp"' EXIT
  make_dump "$dump_tmp"
  mv "$dump_tmp" "$dump" || die "cannot write $dump"
  make_uploads "$tgz_tmp"
  mv "$tgz_tmp" "$tgz" || die "cannot write $tgz"
)

encrypt_and_upload() { # $1 = name of a file in $staging, $2 = folder in the bucket, $3 = a second folder or nothing
  # The passphrase goes in on stdin, so it never shows in the process list. No compression: both files already are.
  # The fixed s2k count is the highest one; without it gpg starts a gpg-agent to choose a count.
  printf %s "$passphrase" | gpg --batch --quiet --no-tty --pinentry-mode loopback --passphrase-fd 0 \
    --symmetric --cipher-algo AES256 --s2k-count 65011712 --compress-algo none \
    --output "$staging/$1.gpg" "$staging/$1" || die "could not encrypt $1"
  rm -f "$staging/$1"
  sh -c "$UPLOAD_CMD \"\$@\"" upload "$staging/$1.gpg" "$2/$1.gpg" || die "could not upload $1.gpg"
  if [ -n "${3:-}" ]; then
    sh -c "$UPLOAD_CMD \"\$@\"" upload "$staging/$1.gpg" "$3/$1.gpg" || die "could not upload $1.gpg to $3"
  fi
  rm -f "$staging/$1.gpg"
}

# Nothing here deletes old objects: the server's key may only add files. The bucket's own expiry rule removes them.
copy_to_s3() (
  destination="S3"
  # Only characters that .env, compose and a password manager all keep as they are, so the copy the owner wrote down
  # is the one that opens the file.
  [[ "$passphrase" =~ ^[A-Za-z0-9+/=._-]{20,}$ ]] \
    || die "GLR_BACKUP_PASSPHRASE is missing, under 20 characters, or not only letters, digits and + / = . _ -; nothing was uploaded"
  mkdir -p "$STAGING_DIR" || die "cannot create $STAGING_DIR"
  free_mb="$(df -Pm "$STAGING_DIR" | awk 'NR == 2 { print $4 }')"
  [ "$free_mb" -ge "$STAGING_MIN_FREE_MB" ] || die "only ${free_mb:-?} MB free for $STAGING_DIR, need $STAGING_MIN_FREE_MB"
  staging="$(mktemp -d "$STAGING_DIR/run.XXXXXX")" || die "cannot write to $STAGING_DIR"
  trap 'rm -rf "$staging"' EXIT
  # Each folder has its own expiry rule on the bucket: nightly/ 30 days, base/ 8 days, monthly/ 7 years.
  nightly="nightly/${ts:0:4}/${ts:4:2}"
  # The first good run of a month also puts the dump and the uploads in monthly/. Not tied to the 1st, so a
  # month whose first night failed still gets its copy.
  month="${ts:0:4}-${ts:4:2}"; monthly=""
  [ "$(cat "$MONTHLY_MARK" 2>/dev/null)" = "$month" ] || monthly="monthly/$month"
  make_dump "$staging/glr-$ts.dump"
  encrypt_and_upload "glr-$ts.dump" "$nightly" "$monthly"
  make_uploads "$staging/glr-uploads-$ts.tgz"
  encrypt_and_upload "glr-uploads-$ts.tgz" "$nightly" "$monthly"
  # Noted as soon as both are there, whatever happens below: a copy in monthly/ stays for years and this server
  # cannot delete it, so a later failure must not make tomorrow's run add another one.
  if [ -n "$monthly" ]; then
    echo "$month" > "$MONTHLY_MARK" || die "cannot write $MONTHLY_MARK"
    echo "backup: also kept this month's long-term copy in $monthly/"
  fi
  make_settings "$staging/glr-settings-$ts.tgz"
  encrypt_and_upload "glr-settings-$ts.tgz" "$nightly"
  make_base "$staging/glr-base-$ts.tar.gz"
  encrypt_and_upload "glr-base-$ts.tar.gz" base
)

# Left by a run that was killed outright. It may hold an unencrypted dump, so clear it even when S3 is now off.
if [ -d "$STAGING_DIR" ]; then
  find "$STAGING_DIR" -mindepth 1 -maxdepth 1 -name 'run.*' -mmin +720 -exec rm -rf {} + || true
fi

# S3 first: a share that is mounted but not answering can hang its copy until cron's time limit ends the run.
share=off; s3=off
if [ -n "$bucket" ]; then
  if copy_to_s3; then s3=ok; else s3=failed; fi
fi
if [ -n "$BACKUP_DIR" ]; then
  if copy_to_share; then share=ok; else share=failed; fi
fi

if [ "$share" != failed ] && [ "$s3" != failed ]; then
  # Every copy is safe now. A failed or slow report must not turn a good backup into a failed one.
  timeout 20 sh -c "$BACKUP_OK_CMD" || echo "backup: the backup is fine, but AWS was not told (expect a backup-missed mail)" >&2
fi
if [ "$s3" = ok ]; then echo "backup: uploaded the dump, uploads, base backup and settings of $ts to S3"; fi
if [ "$share" = ok ]; then
  find "$BACKUP_DIR" -maxdepth 1 -type f \( -name 'glr-*.dump' -o -name 'glr-uploads-*.tgz' \) \
    -mtime +"$KEEP_DAYS" -delete
  find "$BACKUP_DIR" -maxdepth 1 -type f -name '.*.partial' -mtime +0 -delete
  echo "backup: wrote $dump and $tgz"
fi
if [ "$share" = failed ] || [ "$s3" = failed ]; then exit 1; fi
