#!/usr/bin/env bash
# Plain-bash tests for ship-events.sh. Run: bash ops/onprem/test_ship_events.sh
# Fakes psql, curl and aws, so nothing reaches a database or AWS.
set -u
here="$(cd "$(dirname "$0")" && pwd)"
fails=0
check() { if "$@"; then echo "PASS: $name"; else echo "FAIL: $name"; fails=$((fails + 1)); fi; }

root="$(mktemp -d "${TMPDIR:-/tmp}/glr-ship-test.XXXXXX")"
trap 'rm -rf "$root"' EXIT
mkdir "$root/bin"

# psql: keeps every query, answers the "newest id" one with 7 and the other with two events up to id 6.
cat > "$root/bin/fake-psql" <<'EOF'
#!/usr/bin/env bash
sql="$(cat)"; printf '%s\n' "$sql" >> "$CASE/sql"
case "$sql" in
  *"coalesce(max(id), 0)"*) echo 7 ;;
  *) echo "6 2"; echo '[{"message": "{\"level\": \"ERROR\"}", "timestamp": 1}]' ;;
esac
EOF
# curl and aws: keep their arguments, and fail when the arguments match $FAIL_ON.
cat > "$root/bin/curl" <<'EOF'
#!/usr/bin/env bash
cat > "$CASE/stdin"; printf '%s\n' "$*" >> "$CASE/calls"
if [ -n "${FAIL_ON:-}" ] && [[ "$*" =~ $FAIL_ON ]]; then exit 22; fi
case "$*" in *http_code*) printf '\n%s' "${STATUS:-200}" ;; esac
EOF
sed 's/^cat > "$CASE\/stdin"; //' "$root/bin/curl" > "$root/bin/fake-aws"
# df: a system disk at 41% and a fuller Docker disk at 63%.
cat > "$root/bin/df" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' 'Filesystem 1024-blocks Used Available Capacity Mounted on' '/dev/a 100 41 59 41% /' '/dev/b 100 63 37 63% /var/lib/docker'
EOF
# docker compose: four services, of which $RUNNING are running (default: all but web).
cat > "$root/bin/fake-compose" <<'EOF'
#!/usr/bin/env bash
case "$*" in
  "config --services") printf '%s\n' db backend web tunnel ;;
  "ps --services --status running") printf '%s\n' ${RUNNING-db backend tunnel} ;;
  *) exit 1 ;;
esac
EOF
chmod +x "$root/bin/"*

new_case() { # $1 = last sent id, empty for a first run
  CASE="$(mktemp -d "$root/case.XXXXXX")"; mkdir "$CASE/state"; touch "$CASE/calls" "$CASE/sql"
  [ -z "$1" ] || echo "$1" > "$CASE/state/cursor"
  printf '%s\n' GLR_IMAGE_TAG=v1.2.3 GLR_AWS_ACCESS_KEY_ID=TESTKEY GLR_AWS_SECRET_ACCESS_KEY=test/secret \
    GLR_AWS_REGION=xx-test-1 GLR_AWS_LOG_GROUP=/test/events GLR_AWS_METRIC_NAMESPACE=Test/Ns > "$CASE/.env"
  printf '%s\n' 'MemTotal: 1889280 kB' 'MemAvailable: 700416 kB' 'SwapTotal: 4008960 kB' 'SwapFree: 3477504 kB' > "$CASE/meminfo"
}
args=()
ship() { # extra env assignments; the options for ship-events.sh itself are in $args
  env PATH="$root/bin:$PATH" CASE="$CASE" ENV_FILE="$CASE/.env" STATE_DIR="$CASE/state" PSQL_CMD="'$root/bin/fake-psql'" \
    AWS_BIN= MEMINFO="$CASE/meminfo" COMPOSE="$root/bin/fake-compose" "$@" bash "$here/ship-events.sh" ${args[@]+"${args[@]}"} > "$CASE/out" 2>&1
}
cursor_is() { [ "$(cat "$CASE/state/cursor")" = "$1" ]; }
called() { grep -q "$1" "$CASE/calls"; }

name="keys unset: exits 0, reads nothing, calls nothing"
case_unset() {
  new_case 5; sed -i.bak 's/^GLR_AWS_SECRET_ACCESS_KEY=.*/GLR_AWS_SECRET_ACCESS_KEY=/' "$CASE/.env"
  ship && [ ! -s "$CASE/calls" ] && [ ! -s "$CASE/sql" ] && [ ! -s "$CASE/out" ]
}
check case_unset

name="first run: starts at the newest id, sends no old event, sends the heartbeat"
case_first() { new_case ""; ship && cursor_is 7 && ! called PutLogEvents && called MetricName=Heartbeat; }
check case_first

name="sends new events, then moves the cursor to the last one sent"
case_send() { new_case 5; ship && cursor_is 6 && called PutLogEvents && called MetricName=Heartbeat; }
check case_send

name="a failed send keeps the cursor, exits non-zero and sends no heartbeat"
case_fail() { new_case 5; ! ship FAIL_ON=PutLogEvents && cursor_is 5 && called CreateLogStream && ! called Heartbeat; }
check case_fail

name="sends memory, swap, the fuller disk and the services not running in one request"
case_health() {
  new_case 5; ship && called 'MemAvailableMb .*Value=684 .*SwapUsedMb .*Value=519 .*DiskUsedPct .*Value=63 .*ContainersDown .*Value=1 .*HealthUnread .*Value=0 ' || return 1
  new_case 5; ship AWS_BIN="$root/bin/fake-aws" \
    && called 'metric-data MetricName=MemAvailableMb,Value=684,Unit=Megabytes .*MetricName=ContainersDown,Value=1,Unit=Count MetricName=HealthUnread,Value=0,Unit=Count$' || return 1
  # Every service running is 0; a service with no container at all is as down as a stopped one.
  new_case 5; ship RUNNING="db backend web tunnel" && called 'ContainersDown .*Value=0 ' || return 1
  new_case 5; ship RUNNING= && called 'ContainersDown .*Value=4 '
}
check case_health

name="health numbers that cannot be read or sent never stop the events or the heartbeat"
case_health_fails() {
  new_case 5; ship COMPOSE=false MEMINFO="$CASE/none" && grep -q 'could not read ContainersDown' "$CASE/out" \
    && called 'DiskUsedPct .*HealthUnread .*Value=3 ' && ! called MemAvailableMb && ! called ContainersDown \
    && cursor_is 6 && called MetricName=Heartbeat || return 1
  new_case 5; ship FAIL_ON=DiskUsedPct && cursor_is 6 && called MetricName=Heartbeat
}
check case_health_fails

name="the key is never on curl's command line"
case_key() { new_case 5; ship && ! grep -qE 'TESTKEY|test/secret' "$CASE/calls" && grep -q 'TESTKEY:test/secret' "$CASE/stdin"; }
check case_key

name="uses the aws program when there is one"
case_aws() { new_case 5; ship AWS_BIN="$root/bin/fake-aws" && cursor_is 6 && called 'logs put-log-events' && called 'metric-name Heartbeat'; }
check case_aws

name="the query never touches a column that can hold employee data"
# Quoted text is removed first: 'message' is also the name AWS gives to the text of an event.
case_columns() {
  new_case 5; ship && grep -q 'message_pattern' "$CASE/sql" \
    && ! sed "s/'[^']*'//g" "$CASE/sql" | grep -qwE 'message|exception_message|first_frame|thread|SELECT \*|row_to_json|to_jsonb\((waiting|app_event)\)'
}
check case_columns

name="--upload: puts the file with its real hash, key not on the command line, touches no events"
new_upload() {
  new_case 5; echo GLR_AWS_BACKUP_BUCKET=test-bucket >> "$CASE/.env"; echo sealed > "$CASE/a.dump.gpg"
  args=(--upload "$CASE/a.dump.gpg" 2027/01/a.dump.gpg)
}
case_upload() {
  new_upload; ship && [ ! -s "$CASE/sql" ] && ! grep -qE 'TESTKEY|test/secret' "$CASE/calls" \
    && grep -q 'TESTKEY:test/secret' "$CASE/stdin" \
    && called "x-amz-content-sha256: $(sha256sum < "$CASE/a.dump.gpg" | cut -d ' ' -f 1)" \
    && called 'https://test-bucket.s3.xx-test-1.amazonaws.com/2027/01/a.dump.gpg$' || return 1
  new_upload; ship AWS_BIN="$root/bin/fake-aws" && called 's3api put-object --bucket test-bucket --key 2027/01/a.dump.gpg'
}
check case_upload

name="--upload: fails on a curl error, a redirect, blank keys and a file that is not .gpg"
case_upload_fails() {
  new_upload; ! ship FAIL_ON=upload-file || return 1
  new_upload; ! ship STATUS=307 || return 1
  new_upload; echo GLR_AWS_ACCESS_KEY_ID= >> "$CASE/.env"; ! ship && [ ! -s "$CASE/calls" ] || return 1
  new_upload; mv "$CASE/a.dump.gpg" "$CASE/a.dump"; args=(--upload "$CASE/a.dump" 2027/01/a.dump.gpg)
  ! ship && [ ! -s "$CASE/calls" ]
}
check case_upload_fails

[ "$fails" = 0 ] && echo "ALL PASSED" || { echo "$fails FAILED"; exit 1; }
