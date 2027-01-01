#!/usr/bin/env bash
# Plain-bash tests for backup.sh. Run: bash ops/onprem/test_backup.sh
# Fakes the dump, verify, uploads and S3 steps, so no Docker, Postgres or AWS is needed. The encryption is real (gpg).
set -u
here="$(cd "$(dirname "$0")" && pwd)"
script="$here/backup.sh"
fails=0

pass() { echo "PASS: $1"; }
fail() { echo "FAIL: $1"; fails=$((fails + 1)); }
check() { if "$@"; then pass "$name"; else fail "$name"; fi; }

root="$(mktemp -d "${TMPDIR:-/tmp}/glr-backup-test.XXXXXX")"
new_dir() { mktemp -d "$root/case.XXXXXX"; }
count() { find "$1" -maxdepth 1 -name "$2" | wc -l | tr -d ' '; }
entries() { ls -A "$1" | wc -l | tr -d ' '; }
age_file() { touch -t "$(date -v-"$2"d +%Y%m%d%H%M 2>/dev/null || date -d "-$2 days" +%Y%m%d%H%M)" "$1"; }

# Fake uploads volume: a real tgz of one file, so the archive can be checked end to end.
src="$(new_dir)"; echo attachment > "$src/a.pdf"
# Fake base backup and settings: real archives too, with the one file each that backup.sh or a test looks for.
basesrc="$(new_dir)"; echo label > "$basesrc/backup_label"
setsrc="$(new_dir)"; echo "A=1" > "$setsrc/.env"

run_backup() { # $1=BACKUP_DIR, rest = extra env assignments
  local dir="$1"; shift
  # The fake verify only succeeds if it actually receives the dump on stdin.
  # No .env by default, so S3 is off.
  env BACKUP_DIR="$dir" REQUIRE_MOUNT=0 KEEP_DAYS=30 ENV_FILE=/dev/null \
    DUMP_CMD="echo fake-dump-bytes" VERIFY_CMD="grep -q fake-dump-bytes" \
    UPLOADS_CMD="tar czf - -C '$src' ." BASE_CMD="cd '$basesrc' && tar czf - backup_label" \
    SETTINGS_CMD="cd '$setsrc' && tar czf - .env" MONTHLY_MARK="$dir.month" \
    BACKUP_OK_CMD="touch '$dir.reported'" "$@" bash "$script" >/dev/null 2>&1
}

# Seeds one old and one recent file of each kind backup.sh manages, plus look-alikes it must keep.
seed_old() {
  touch "$1/glr-old.dump" "$1/glr-uploads-old.tgz"
  age_file "$1/glr-old.dump" 40; age_file "$1/glr-uploads-old.tgz" 40
}

name="happy path: one dump + one uploads archive, same timestamp, nothing else"
case_happy() {
  local d; d="$(new_dir)"
  run_backup "$d" || return 1
  local dump tgz; dump="$(ls "$d" | grep -E '^glr-[0-9]{8}-[0-9]{6}\.dump$')" || return 1
  tgz="$(ls "$d" | grep -E '^glr-uploads-[0-9]{8}-[0-9]{6}\.tgz$')" || return 1
  local ts="${dump#glr-}"; [ "glr-uploads-${ts%.dump}.tgz" = "$tgz" ] || return 1
  [ "$(cat "$d/$dump")" = "fake-dump-bytes" ] && tar tzf "$d/$tgz" | grep -q 'a.pdf' && [ "$(entries "$d")" = 2 ]
}
check case_happy

name="prunes old glr-*.dump, glr-uploads-*.tgz and stale .partial only"
case_prune() {
  local d; d="$(new_dir)"
  seed_old "$d"
  touch "$d/glr-recent.dump" "$d/glr-uploads-recent.tgz" "$d/other-old.dump" "$d/glr-old.txt" \
        "$d/.glr-stale.dump.partial" "$d/.glr-fresh.dump.partial"
  age_file "$d/glr-recent.dump" 5; age_file "$d/glr-uploads-recent.tgz" 5
  age_file "$d/other-old.dump" 40; age_file "$d/glr-old.txt" 40; age_file "$d/.glr-stale.dump.partial" 2
  run_backup "$d" || return 1
  [ ! -e "$d/glr-old.dump" ] && [ ! -e "$d/glr-uploads-old.tgz" ] && [ ! -e "$d/.glr-stale.dump.partial" ] \
    && [ -e "$d/glr-recent.dump" ] && [ -e "$d/glr-uploads-recent.tgz" ] && [ -e "$d/.glr-fresh.dump.partial" ] \
    && [ -e "$d/other-old.dump" ] && [ -e "$d/glr-old.txt" ] \
    && [ "$(count "$d" 'glr-*.dump')" = 2 ] && [ "$(count "$d" 'glr-uploads-*.tgz')" = 2 ]
}
check case_prune

# Each failure leaves the two seeded old files (nothing pruned), no .partial and no new tgz.
# $1 = expected glr-*.dump count: 1 (only the seeded one) when the DB step fails, 2 when only the
# uploads step fails (the verified dump from the same run is kept).
fails_cleanly() {
  local want_dumps="$1"; shift
  local d; d="$(new_dir)"
  seed_old "$d"
  ! run_backup "$d" "$@" && [ -e "$d/glr-old.dump" ] && [ -e "$d/glr-uploads-old.tgz" ] \
    && [ "$(count "$d" 'glr-uploads-*.tgz')" = 1 ] && [ -z "$(find "$d" -name '.*.partial')" ] \
    && [ "$(count "$d" 'glr-*.dump')" = "$want_dumps" ] && [ ! -e "$d.reported" ]
}

name="failing dump: non-zero, nothing written, nothing pruned"
check fails_cleanly 1 DUMP_CMD=false
name="empty dump: non-zero, nothing written, nothing pruned"
# A permissive verify isolates the empty-dump guard from the verify step.
check fails_cleanly 1 DUMP_CMD=true VERIFY_CMD=cat
name="verify rejects a dump it does not receive on stdin"
check fails_cleanly 1 DUMP_CMD="echo other-bytes"
name="failing verify: non-zero, nothing written, nothing pruned"
check fails_cleanly 1 VERIFY_CMD=false
name="failing uploads archive: non-zero, no tgz, nothing pruned (verified dump kept)"
check fails_cleanly 2 UPLOADS_CMD=false
name="unreadable uploads archive: non-zero, no tgz, nothing pruned (verified dump kept)"
check fails_cleanly 2 UPLOADS_CMD="echo not-a-tarball"

if command -v timeout >/dev/null; then
  name="a full backup is reported to AWS"
  case_reported() { local d; d="$(new_dir)"; run_backup "$d" && [ -e "$d.reported" ]; }
  check case_reported
fi
name="a failing AWS report does not fail the backup"
case_report_fails() { local d; d="$(new_dir)"; run_backup "$d" BACKUP_OK_CMD=false && [ "$(entries "$d")" = 2 ]; }
check case_report_fails

name="missing BACKUP_DIR: non-zero, dir not created"
case_missing() { local d; d="$(new_dir)"; rmdir "$d"; ! run_backup "$d" && [ ! -e "$d" ]; }
check case_missing

# Mount guard: a plain (unmounted) dir is refused when REQUIRE_MOUNT=1, the default, so an
# unmounted SMB share never silently fills the VM's own disk.
if command -v mountpoint >/dev/null; then
  name="unmounted BACKUP_DIR refused by default"
  case_unmounted() { local d; d="$(new_dir)"; ! run_backup "$d" REQUIRE_MOUNT=1 && [ -z "$(ls -A "$d")" ]; }
  check case_unmounted
else
  echo "SKIP: unmounted BACKUP_DIR refused by default (no mountpoint command here)"
fi

# S3. Each case has its own folder: share/, staging/, bucket/ (what the fake upload received) and .env.
# The fake upload opens what it gets with the passphrase, so a file that is not encrypted never reaches bucket/.
pass=test-only-passphrase-0123456789
cat > "$root/fake-upload" <<'EOF'
#!/usr/bin/env bash
echo "$2" >> "$CASE/calls"
[ -z "${FAIL_ON:-}" ] || ! [[ "$2" =~ $FAIL_ON ]] || exit 1
mkdir -p "$CASE/bucket/$(dirname "$2")"
echo "$PASS" | gpg --batch --quiet --pinentry-mode loopback --passphrase-fd 0 --decrypt "$1" > "$CASE/bucket/${2%.gpg}"
EOF
s3_case() {
  c="$(new_dir)"; mkdir "$c/share" "$c/staging"; touch "$c/calls"
  printf '%s\n' GLR_AWS_BACKUP_BUCKET=test-bucket "GLR_BACKUP_PASSPHRASE=$pass" > "$c/.env"
}
s3_backup() { # extra env assignments
  run_backup "$c/share" ENV_FILE="$c/.env" STAGING_DIR="$c/staging" STAGING_MIN_FREE_MB=1 \
    CASE="$c" PASS="$pass" UPLOAD_CMD="bash '$root/fake-upload'" "$@"
}
in_s3() { # the files of one run, each in its folder, equal to the originals once decrypted
  local night=nightly/[0-9][0-9][0-9][0-9]/[0-9][0-9] dump tgz
  dump="$(cd "$c/bucket" && ls $night/glr-2*.dump)" || return 1
  tgz="$(cd "$c/bucket" && ls $night/glr-uploads-2*.tgz)" || return 1
  [ "$(cat "$c/bucket/$dump")" = fake-dump-bytes ] && tar tzf "$c/bucket/$tgz" | grep -q a.pdf \
    && tar tzf "$c/bucket"/base/glr-base-2*.tar.gz | grep -qx backup_label \
    && tar tzf "$c/bucket"/$night/glr-settings-2*.tgz | grep -qx .env \
    && ! grep -qv '\.gpg$' "$c/calls"
}
monthly_files() { find "$c/bucket/monthly" -type f 2>/dev/null | wc -l | tr -d ' '; }
in_share() { [ "$(count "$c/share" 'glr-2*.dump')" = 1 ] && [ "$(count "$c/share" 'glr-uploads-2*.tgz')" = 1 ]; }
staging_empty() { [ -z "$(ls -A "$c/staging")" ]; }
reported() { [ -e "$c/share.reported" ]; }

if command -v gpg >/dev/null; then
  name="share and S3: both get a copy, S3 only encrypted files, nothing left in staging, reported"
  case_both() { s3_case; s3_backup && in_share && in_s3 && staging_empty && reported; }
  check case_both
  name="the first good run of a month keeps the dump and the uploads in monthly/ too, later runs do not"
  case_monthly() {
    s3_case; s3_backup FAIL_ON=uploads; [ ! -e "$c/share.month" ] || return 1   # not noted before both are there
    s3_backup || return 1
    local month; month="$(cat "$c/share.month")"; [[ "$month" =~ ^[0-9]{4}-[0-9]{2}$ ]] || return 1
    ls "$c/bucket/monthly/$month"/glr-2*.dump "$c/bucket/monthly/$month"/glr-uploads-2*.tgz > /dev/null || return 1
    local before; before="$(monthly_files)"; : > "$c/calls"; sleep 1
    s3_backup && [ "$(monthly_files)" = "$before" ] && [ "$(wc -l < "$c/calls")" -eq 4 ] || return 1
    # A later step failing must not make the next run add a second long-term copy.
    s3_case; ! s3_backup BASE_CMD=false && [ -e "$c/share.month" ] && [ "$(monthly_files)" = 2 ] || return 1
    s3_backup && [ "$(monthly_files)" = 2 ]
  }
  check case_monthly
  name="a base backup that fails or is not one: non-zero, not reported"
  case_base_fails() {
    s3_case; ! s3_backup BASE_CMD=false && ! reported && staging_empty || return 1
    s3_case; ! s3_backup BASE_CMD="tar czf - -C '$src' ." && ! reported && staging_empty
  }
  check case_base_fails
  name="share down: S3 still gets its copy, but the run fails and is not reported"
  case_share_down() { s3_case; rmdir "$c/share"; ! s3_backup && in_s3 && staging_empty && ! reported; }
  check case_share_down
  name="share switched off: S3 alone is a full backup, and a failed upload still fails"
  case_s3_only() {
    s3_case; s3_backup BACKUP_DIR= && in_s3 && reported || return 1
    s3_case; ! s3_backup BACKUP_DIR= FAIL_ON=dump && ! reported
  }
  check case_s3_only
  name="failed upload: non-zero, not reported, nothing left in staging; the share has its copy and is pruned"
  case_upload_fails() {
    s3_case; seed_old "$c/share"
    ! s3_backup FAIL_ON=uploads && ! reported && staging_empty && in_share && [ ! -e "$c/share/glr-old.dump" ]
  }
  check case_upload_fails
  name="no usable passphrase, or too little free disk: nothing uploaded, non-zero; the share has its copy"
  case_s3_refuses() {
    local p
    for p in "" short "has a space in it, 0123456789"; do
      s3_case; echo "GLR_BACKUP_PASSPHRASE=$p" >> "$c/.env"
      ! s3_backup && [ ! -s "$c/calls" ] && in_share && staging_empty && ! reported || return 1
    done
    s3_case; ! s3_backup STAGING_MIN_FREE_MB=999999999999 && [ ! -s "$c/calls" ] && in_share && ! reported
  }
  check case_s3_refuses
  name="a staging folder left by a killed run is removed, a fresh one is kept"
  case_stale() {
    s3_case; mkdir "$c/staging/run.old" "$c/staging/run.fresh"; touch "$c/staging/run.old/glr.dump"
    age_file "$c/staging/run.old" 2
    s3_backup && [ "$(ls -A "$c/staging")" = run.fresh ]
  }
  check case_stale
else
  echo "SKIP: the S3 cases (no gpg command here)"
fi

rm -rf "$root"
[ "$fails" = 0 ] && echo "ALL PASSED" || { echo "$fails FAILED"; exit 1; }
