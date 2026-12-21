#!/usr/bin/env bash
# What is slow right now: the slowest requests, queries and table reads. See README.md "Speed report".
#   ./speed-report.sh [--days N]   print the report and save the same text (N is for the requests, default 14)
#   ./speed-report.sh --reset      the same, then ask, then set the query counters back to zero
# Without --reset it changes nothing in the database: every read runs in a read only session.
#   REPORT_DIR   where reports go (default ~/speed-reports, outside the git folder)
#   PSQL_CMD     psql on the live database, reading SQL from stdin (overridable for tests)
set -euo pipefail
umask 077

here="$(cd "$(dirname "$0")" && pwd)"
REPORT_DIR="${REPORT_DIR:-$HOME/speed-reports}"
PSQL_CMD="${PSQL_CMD:-docker compose --project-directory $here exec -T db psql -U postgres -d hris}"
days=14
reset=0

die() { echo "speed-report: $*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --days) [[ "${2:-}" =~ ^[1-9][0-9]{0,3}$ ]] || die "--days needs a whole number, such as --days 7"
            days="$2"; shift 2 ;;
    --reset) reset=1; shift ;;
    *) die "unknown option $1 (use --days N or --reset)" ;;
  esac
done

psql_raw() { sh -c "$PSQL_CMD -X -q -v ON_ERROR_STOP=1 -P pager=off -P footer=off $1"; }
# $1 = extra psql flags, SQL on stdin.
read_sql() { { echo "SET default_transaction_read_only = on; SET timezone = 'Asia/Bangkok';"; cat; } | psql_raw "${1:-}"; }
value() { read_sql -At <<<"$1" | tr -d '\r'; }

value "SELECT 1" > /dev/null || die "cannot reach the database"
mkdir -p "$REPORT_DIR" || die "cannot create $REPORT_DIR, nothing was reset"
previous="$(find "$REPORT_DIR" -maxdepth 1 -name 'speed-*.txt' | sort | tail -1)"
have_queries=1
value "SELECT count(*) FROM pg_stat_statements" > /dev/null 2>&1 || have_queries=0

# One line per request kind: p95 is the upper edge of the band where 95% of the calls are reached, so it is a
# ceiling ("under 5 s"), except in the last band, which has no edge and shows the slowest call instead.
requests() { # $1 = filter, $2 = order
  read_sql <<SQL
WITH sums AS (
  SELECT method, route, sum(calls) AS calls, sum(errors) AS errors, sum(total_ms) AS total_ms, max(max_ms) AS max_ms,
         ARRAY[sum(le_100), sum(le_250), sum(le_500), sum(le_1000), sum(le_2000), sum(le_5000), sum(le_10000)] AS bands
    FROM hr.request_timing
   WHERE hour_at >= now() - make_interval(days => $days)
   GROUP BY method, route
), timed AS (
  SELECT s.*, (SELECT min(edge) FROM (
                 SELECT edges.edge, sum(s.bands[edges.n]) OVER (ORDER BY edges.n) AS reached
                   FROM unnest(ARRAY[100, 250, 500, 1000, 2000, 5000, 10000]) WITH ORDINALITY AS edges(edge, n)
               ) running WHERE reached >= s.calls * 0.95) AS edge
    FROM sums s
)
SELECT method || ' ' || route AS request, calls, errors,
       round(total_ms / 1000.0, 1) AS "total s", round(total_ms / calls) AS "average ms",
       CASE WHEN edge IS NULL THEN 'up to ' || round(max_ms / 1000.0, 1) || ' s'
            ELSE 'under ' || trim_scale(edge / 1000.0) || ' s' END AS p95,
       round(max_ms / 1000.0, 1) AS "slowest s"
  FROM timed WHERE $1 ORDER BY $2 LIMIT 15;
SQL
}

# The server already swaps values for placeholders. This hides anything that slipped through: comments, quoted text
# and any run of 4 or more digits. Text with a backslash or a dollar quote is cut at its first quote, because those
# are the two cases where the end of a quote cannot be told for sure.
queries() { # $1 = filter, $2 = order
  read_sql <<SQL
WITH shown AS (
  SELECT calls, total_exec_time, mean_exec_time,
         CASE WHEN query ~ '\\\\' OR query ~ '\\\$[[:alpha:]_]*\\\$'
              THEN regexp_replace(query, '(''|"|--|/\*|\\\$[[:alpha:]_]*\\\$).*\$', '?')
              ELSE regexp_replace(query,
                '--[^\n]*|/\*([^*]|\*+[^*/])*(\*+/|\$)|''([^'']|'''')*(''|\$)|"[^"]*("|\$)', '?', 'g') END AS masked
    FROM pg_stat_statements
   WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
)
SELECT calls, round(total_exec_time::numeric / 1000, 1) AS "total s", round(mean_exec_time::numeric, 1) AS "average ms",
       left(regexp_replace(regexp_replace(masked, '\d{4,}', '#', 'g'), '\s+', ' ', 'g'), 220) AS query
  FROM shown WHERE $1 ORDER BY $2 LIMIT 15;
SQL
}

# What the last saved report noted for each table, so this one can show the change. Only names and numbers pass.
old_counters() {
  [ -n "$previous" ] || return 0
  sed -n 's/^Table counters for the next report: //p' "$previous" | tail -1 | tr -cd 'a-z0-9_.= '
}

tables() {
  read_sql <<SQL
WITH old AS (
  SELECT split_part(item, '=', 1) AS name, split_part(item, '=', 2)::bigint AS was
    FROM regexp_split_to_table('$(old_counters)', ' +') AS item WHERE item ~ '^[a-z0-9_.]+=[0-9]+\$'
), now_at AS (
  SELECT schemaname || '.' || relname AS name, seq_scan, seq_tup_read FROM pg_stat_user_tables
), change AS (
  SELECT n.name, n.seq_tup_read AS total, n.seq_scan,
         CASE WHEN o.was <= n.seq_tup_read THEN n.seq_tup_read - o.was ELSE n.seq_tup_read END AS since
    FROM now_at n LEFT JOIN old o USING (name)
)
SELECT name AS "table", since AS "rows read since last report", total AS "rows read in total", seq_scan AS "full scans in total"
  FROM change WHERE since > 0 ORDER BY since DESC, name LIMIT 15;
SQL
}

report() {
  echo "Speed report, $(value "SELECT to_char(now(), 'YYYY-MM-DD HH24:MI')") (Bangkok time)"
  echo
  echo "== Requests, last $days days: most time in total =="
  requests "true" "total_ms DESC, method, route"
  echo
  echo "== Requests, last $days days: slowest p95 (at least 20 calls) =="
  echo "p95 is the time 95% of the calls stay under."
  requests "calls >= 20" "coalesce(edge, max_ms) DESC, total_ms DESC, method, route"
  echo
  if [ "$have_queries" = 1 ]; then
    local since; since="$(value "SELECT to_char(stats_reset, 'YYYY-MM-DD HH24:MI') FROM pg_stat_statements_info")"
    echo "== Queries, counting since $since: most time in total =="
    queries "true" "total_exec_time DESC"
    echo
    echo "== Queries, counting since $since: slowest average (at least 20 calls) =="
    queries "calls >= 20" "mean_exec_time DESC, total_exec_time DESC"
  else
    echo "== Queries =="
    echo "pg_stat_statements is not on, so there are no query numbers. See README.md \"Speed report\"."
  fi
  echo
  echo "== Tables read from start to end =="
  echo "Compared with: $([ -n "$previous" ] && basename "$previous" || echo "nothing, this is the first report")"
  echo "Counting since: $(value "SELECT coalesce(to_char(stats_reset, 'YYYY-MM-DD HH24:MI'), 'the database was created') FROM pg_stat_database WHERE datname = current_database()")"
  tables
  echo
  local counters
  counters="$(value "SELECT string_agg(schemaname || '.' || relname || '=' || seq_tup_read, ' ' ORDER BY schemaname, relname) FROM pg_stat_user_tables WHERE seq_tup_read > 0")"
  echo "Table counters for the next report: $counters"
}

file="$REPORT_DIR/speed-$(date +%Y%m%d-%H%M%S).txt"
partial="$REPORT_DIR/.speed.partial"
trap 'rm -f "$partial"' EXIT
# Not inside an `if` or before `||`: bash would then carry on after a failed section.
report > "$partial"
[ -s "$partial" ] || die "the report is empty, nothing was saved or reset"
mv "$partial" "$file"
cat "$file"
echo
echo "Saved to $file"

if [ "$reset" = 1 ]; then
  [ "$have_queries" = 1 ] || die "pg_stat_statements is not on, so there is nothing to reset"
  printf 'This sets the query counters back to zero for everyone. Type reset to go on: '
  read -r answer || answer=""
  [ "$answer" = reset ] || die "not reset"
  echo "SELECT pg_stat_statements_reset();" | psql_raw -At > /dev/null
  echo "Query counters are back to zero."
fi
