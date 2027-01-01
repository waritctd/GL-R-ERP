#!/usr/bin/env bash
# Sends the server's health numbers and new WARN and ERROR rows of hr.app_event to AWS CloudWatch, then a heartbeat.
# Runs from cron every minute. See README.md "Error alerts (AWS)".
#   ./ship-events.sh                    send the health numbers, ship new events, then send Heartbeat = 1
#   ./ship-events.sh --metric BackupOk  only send that metric = 1 (backup.sh uses this)
#   ./ship-events.sh --metric NAME 7    only send that metric with that whole number (ship-wal.sh uses this)
#   ./ship-events.sh --upload FILE KEY  only put an encrypted file in the backup bucket (backup.sh uses this)
# Of an event, only code leaves the office: templates, class names and stack frames. Never add message,
# exception_message, first_frame or thread to the query below: they can hold a name, a salary or an ID number.
#   ENV_FILE    where the GLR_AWS_* settings are (default .env next to this script)
#   STATE_DIR   keeps the id of the last event sent (default ~/.glr-ship-events)
#   PSQL_CMD    psql on the live database, reading SQL from stdin (overridable for tests)
#   AWS_BIN     the aws program; empty means use curl 7.76 or newer (default: aws if it is installed)
#   MEMINFO     the kernel's memory table (default /proc/meminfo; overridable for tests)
#   COMPOSE     docker compose on this stack (overridable for tests)
set -euo pipefail
umask 077

here="$(cd "$(dirname "$0")" && pwd)"
. "$here/settings.sh"
STATE_DIR="${STATE_DIR:-$HOME/.glr-ship-events}"
PSQL_CMD="${PSQL_CMD:-docker compose --project-directory $here exec -T db psql -U postgres -d hris}"
AWS_BIN="${AWS_BIN-$(command -v aws || true)}"
MEMINFO="${MEMINFO:-/proc/meminfo}"
COMPOSE="${COMPOSE:-docker compose --project-directory $here}"

die() { echo "ship-events: $(date '+%F %T') $*" >&2; exit 1; }

needed() { # $1 = setting, $2 = the characters it may hold
  local value; value="$(setting "$1")"
  [[ "$value" =~ ^[$2]+$ ]] || die "$1 is missing or malformed in $ENV_FILE"
  printf %s "$value"
}

key="$(setting GLR_AWS_ACCESS_KEY_ID)"
secret="$(setting GLR_AWS_SECRET_ACCESS_KEY)"
if [ -z "$key" ] || [ -z "$secret" ]; then
  # Leaving quietly here would make a backup that was never uploaded look fine.
  [ "${1:-}" != --upload ] || die "cannot upload: the two AWS keys are not both set in $ENV_FILE"
  exit 0   # not set up yet
fi
region="$(needed GLR_AWS_REGION 'a-z0-9-')"

# The key goes to curl on stdin and to aws in the environment, so it never shows in the process list.
signed_curl() { # $1 = service name for the signature, rest = curl arguments
  local service="$1"; shift
  printf 'user = "%s:%s"\n' "$key" "$secret" \
    | curl --config - --aws-sigv4 "aws:amz:$region:$service" \
        --silent --show-error --fail-with-body --connect-timeout 5 --max-time 30 "$@"
}
aws_cli() {
  AWS_ACCESS_KEY_ID="$key" AWS_SECRET_ACCESS_KEY="$secret" AWS_DEFAULT_REGION="$region" AWS_PAGER="" \
    "$AWS_BIN" --cli-connect-timeout 5 --cli-read-timeout 30 --output json "$@"
}

logs_api() { # $1 = PutLogEvents or CreateLogStream, $2 = file with the JSON request
  if [ -z "$AWS_BIN" ]; then
    signed_curl logs -H 'Content-Type: application/x-amz-json-1.1' -H "X-Amz-Target: Logs_20140328.$1" \
      --data-binary "@$2" "https://logs.$region.amazonaws.com/"
  elif [ "$1" = PutLogEvents ]; then
    aws_cli logs put-log-events --cli-input-json "file://$2"
  else
    aws_cli logs create-log-stream --cli-input-json "file://$2"
  fi
}

send_metric() { # $1 = metric name, $2 = a whole number (default 1)
  if [ -z "$AWS_BIN" ]; then
    signed_curl monitoring --data-urlencode Action=PutMetricData --data-urlencode Version=2010-08-01 \
      --data-urlencode "Namespace=$namespace" --data-urlencode "MetricData.member.1.MetricName=$1" \
      --data-urlencode "MetricData.member.1.Value=${2:-1}" "https://monitoring.$region.amazonaws.com/" > /dev/null
  else
    aws_cli cloudwatch put-metric-data --namespace "$namespace" --metric-name "$1" --value "${2:-1}" > /dev/null
  fi
}

# Memory, swap, disk and stopped services, in one request. Numbers only, so nothing here can hold personal data.
send_health() {
  local mem swap disk down expected running i=0 unread=0 name value unit
  local -a curl_args=() cli_args=()
  mem="$(awk '$1 == "MemAvailable:" { print int($2 / 1024) }' "$MEMINFO" 2>/dev/null)" || mem=""
  swap="$(awk '$1 == "SwapTotal:" { t = $2 } $1 == "SwapFree:" { f = $2 } END { if (t != "") print int((t - f) / 1024) }' "$MEMINFO" 2>/dev/null)" || swap=""
  # The fuller of the system disk and the disk Docker keeps the database on (today they are the same one).
  disk="$({ df -P / /var/lib/docker 2>/dev/null || true; } | awk 'NR > 1 { sub("%", "", $5); if ($5 + 0 > m) m = $5 + 0 } END { print m }')" || disk=""
  # The services in docker-compose.yml that are not running now. Counting services, not containers: a container
  # that was removed still counts as down, and one left behind by "docker compose run" does not.
  down=""
  if expected="$(timeout 20 $COMPOSE config --services 2>/dev/null)" && [ -n "$expected" ] \
    && running="$(timeout 20 $COMPOSE ps --services --status running 2>/dev/null)"; then
    down="$(grep -cvxFf <(printf '%s\n' "$running") <<<"$expected" || true)"
  fi
  add() { # $1 = metric name, $2 = unit, $3 = value
    i=$((i + 1))
    curl_args+=(--data-urlencode "MetricData.member.$i.MetricName=$1" --data-urlencode "MetricData.member.$i.Value=$3"
                --data-urlencode "MetricData.member.$i.Unit=$2")
    cli_args+=("MetricName=$1,Value=$3,Unit=$2")
  }
  for name in MemAvailableMb:Megabytes:"$mem" SwapUsedMb:Megabytes:"$swap" DiskUsedPct:Percent:"$disk" ContainersDown:Count:"$down"; do
    value="${name##*:}"; unit="${name#*:}"; unit="${unit%%:*}"; name="${name%%:*}"
    if [[ "$value" =~ ^[0-9]+$ ]]; then add "$name" "$unit" "$value"
    else unread=$((unread + 1)); echo "ship-events: $(date '+%F %T') could not read $name" >&2; fi
  done
  # A number that is left out keeps its own alarm quiet, so say how many are missing: this one has an alarm too.
  add HealthUnread Count "$unread"
  if [ -z "$AWS_BIN" ]; then
    signed_curl monitoring --data-urlencode Action=PutMetricData --data-urlencode Version=2010-08-01 \
      --data-urlencode "Namespace=$namespace" "${curl_args[@]}" "https://monitoring.$region.amazonaws.com/" > /dev/null
  else
    aws_cli cloudwatch put-metric-data --namespace "$namespace" --metric-data "${cli_args[@]}" > /dev/null
  fi
}

upload() { # $1 = file, $2 = object key
  if [ -n "$AWS_BIN" ]; then
    aws_cli s3api put-object --bucket "$bucket" --key "$2" --body "$1" > /dev/null
    return
  fi
  local sum answer
  # curl signs the hash in this header; without it S3 gets UNSIGNED-PAYLOAD and does not check the file itself.
  sum="$(sha256sum < "$1" | cut -d ' ' -f 1)" || return 1
  # 15 minutes a file: up to six uploads (four a night, two more once a month), the dumps and the copy to the share
  # must fit in the 2 hours cron gives backup.sh.
  answer="$(signed_curl s3 --max-time 900 -H "x-amz-content-sha256: $sum" --upload-file "$1" \
    --write-out '\n%{http_code}' "https://$bucket.s3.$region.amazonaws.com/$2")" \
    && [[ "${answer##*$'\n'}" == 2?? ]] || { printf '%s\n' "$answer" >&2; return 1; }   # a redirect is a failure too
}

if [ "${1:-}" = --upload ]; then
  [ $# = 3 ] && [ -s "$2" ] || die "--upload needs a file that is not empty and an object key"
  # Only .gpg on purpose: an unencrypted backup must never leave the office.
  [[ "$2" == *.gpg && "$3" =~ ^[A-Za-z0-9/_.-]+\.gpg$ ]] || die "--upload only takes an encrypted .gpg file"
  bucket="$(needed GLR_AWS_BACKUP_BUCKET 'a-z0-9-')"
  # S3 takes at most 5 GB in one request. Say so here, or the only sign would be a refusal every night.
  [ "$(wc -c < "$2")" -lt 5000000000 ] || die "$2 is over 5 GB, too big for one upload; see README.md Backups"
  upload "$2" "$3" || die "could not upload $3"
  exit 0
fi

namespace="$(needed GLR_AWS_METRIC_NAMESPACE 'A-Za-z0-9/_.#-')"
if [ "${1:-}" = --metric ]; then
  [[ "${2:-}" =~ ^[A-Za-z]+$ && "${3:-1}" =~ ^[0-9]+$ ]] || die "--metric needs a metric name, then at most a whole number"
  send_metric "$2" "${3:-1}" || die "could not send the metric $2"
  exit 0
fi
[ $# = 0 ] || die "unknown option $1"

# First on purpose, and never fatal: when the database cannot be read below, these numbers usually say why.
send_health || echo "ship-events: $(date '+%F %T') could not send the health numbers" >&2

group="$(needed GLR_AWS_LOG_GROUP 'A-Za-z0-9/_.#-')"
stream="$(hostname | tr -cd 'A-Za-z0-9._-')"
[ -n "$stream" ] || die "this machine has no usable host name"
version="$(setting GLR_IMAGE_TAG | tr -cd 'A-Za-z0-9._-')"

mkdir -p "$STATE_DIR" || die "cannot create $STATE_DIR"
cursor_file="$STATE_DIR/cursor"
work="$(mktemp -d "$STATE_DIR/work.XXXXXX")" || die "cannot write to $STATE_DIR"
trap 'rm -rf "$work"' EXIT

read_sql() { { echo "SET default_transaction_read_only = on;"; cat; } | sh -c "$PSQL_CMD -X -q -At -v ON_ERROR_STOP=1" | tr -d '\r'; }
save_cursor() { echo "$1" > "$work/cursor" && mv "$work/cursor" "$cursor_file" || die "cannot write $cursor_file"; }

newest="$(read_sql <<<"SELECT coalesce(max(id), 0) FROM hr.app_event;")" || die "cannot read hr.app_event"
[[ "$newest" =~ ^[0-9]+$ ]] || die "cannot read the newest event id"
if [ ! -e "$cursor_file" ]; then
  save_cursor "$newest"   # first run: start from now, never send old rows
fi
cursor="$(cat "$cursor_file")"
[[ "$cursor" =~ ^[0-9]+$ ]] || die "$cursor_file is damaged; delete it to start again from now"
if [ "$cursor" -gt "$newest" ]; then
  # A restored backup starts counting again from a lower id.
  echo "ship-events: $(date '+%F %T') the newest event is $newest but $cursor was already sent; starting again from now"
  cursor="$newest"; save_cursor "$cursor"
fi

if [ "$newest" -gt "$cursor" ]; then
  # First line: last id and number of rows. Second line: the events. One request may hold 1 MiB and span 24 hours,
  # and its events must be in time order, so stop before either limit; the next run takes the rest.
  read_sql > "$work/rows" <<SQL || die "cannot read hr.app_event (is the backend at the version that adds message_pattern?)"
WITH waiting AS (
  SELECT id, at, jsonb_build_object(
           'id', id, 'at', at, 'kind', kind, 'level', level, 'logger', logger, 'message_pattern', message_pattern,
           'exception_type', exception_type, 'stack_frames', stack_frames,
           -- The caller of the API can choose this one, so only the ids we make ourselves pass.
           'correlation_id', CASE WHEN correlation_id ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\$' THEN correlation_id END,
           'duration_ms', duration_ms, 'version', '$version')::text AS body
    FROM hr.app_event
   WHERE id > $cursor AND level IN ('WARN', 'ERROR')
     -- Rows do not always commit in id order (a restart writes from two threads), so leave the newest a moment:
     -- passing an id that has not committed yet would skip it for good.
     AND at < now() - interval '10 seconds'
   ORDER BY id LIMIT 500
), measured AS (
  -- Escaped once more inside the request, so count the escaped size.
  SELECT id, at, body, sum(octet_length(to_jsonb(body)::text) + 60) OVER (ORDER BY id) AS bytes,
         max(at) OVER (ORDER BY id) - min(at) OVER (ORDER BY id) AS span
    FROM waiting
)
SELECT max(id) || ' ' || count(*) || E'\n' || jsonb_agg(jsonb_build_object(
         'timestamp', floor(extract(epoch FROM at) * 1000)::bigint, 'message', body) ORDER BY at, id)
  FROM measured WHERE bytes < 1000000 AND span < interval '23 hours';
SQL
  last=""; rows=0
  read -r last rows < "$work/rows" || true
  if [ -n "$last" ]; then
    [[ "$last $rows" =~ ^[0-9]+\ [0-9]+$ ]] || die "unexpected answer from the database"
    { printf '{"logGroupName":"%s","logStreamName":"%s","logEvents":' "$group" "$stream"
      sed -n 2p "$work/rows"; echo '}'; } > "$work/events.json"
    printf '{"logGroupName":"%s","logStreamName":"%s"}' "$group" "$stream" > "$work/stream.json"
    # The stream is missing only on the very first send, so create it when a send fails and try once more.
    if logs_api PutLogEvents "$work/events.json" > "$work/answer" 2>&1 \
      || { logs_api CreateLogStream "$work/stream.json" >> "$work/answer" 2>&1 \
           && logs_api PutLogEvents "$work/events.json" > "$work/answer" 2>&1; }; then
      echo "ship-events: $(date '+%F %T') sent $rows events, up to id $last"
    elif grep -qE 'InvalidParameterException|SerializationException|ValidationException' "$work/answer"; then
      # AWS will refuse these same events on every run. Pass them, or nothing newer would ever be sent.
      cat "$work/answer" >&2
      echo "ship-events: $(date '+%F %T') AWS refused $rows events for good; skipped up to id $last (they are still in hr.app_event)" >&2
    else
      cat "$work/answer" >&2; die "could not send $rows events; they stay in line for the next run"
    fi
    save_cursor "$last"
    # AWS accepts the request but drops events older than 14 days, and says so here.
    if grep -q rejectedLogEventsInfo "$work/answer"; then cat "$work/answer"; fi
  fi
fi

# Last on purpose: no heartbeat when the database cannot be read or the events cannot be sent, so that also alerts.
send_metric Heartbeat || die "could not send the heartbeat"
