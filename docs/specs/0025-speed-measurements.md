# 0025. Speed measurements, a 10 times test database, and the end of the request log

**Date**: 2026-12-16
**Status**: In Progress

## Summary

Every speed feature in this scope needs a number before and after, and today nobody can see one. This spec adds three things: a small production table of request times with no names in it, a script that prints the slowest requests and database queries, and a local made up database at 10 times today's size with a script that times each screen in a real browser. It also removes the request log (`hr.activity_log`) and its two tabs, because the owner no longer needs a record of every click. Who approved what, and the list of system errors, stay.

## Context

> ⚠️ Premise note: the scope says nothing records how long a request takes. That is not right. `ActivityLogFilter` has stored a duration for every `/api/` request since V157. What was missing is a way to see those times per endpoint, and any record of slow queries. The real numbers already change the order of work, see below.

The owner's target is a usable screen in about 1 second on office wifi and 2 seconds on a phone, holding at 10 times today's data. Features 45 to 52 are all judged against it, so without numbers each one would be a guess.

One approved, read only look at production request times (the 14 days to 2026-12-16, totals per endpoint only) showed:

| Request | Middle time | Slowest 5% start at |
|---|---|---|
| `GET /api/tickets/{id}/procurement-source` | 0.7 s | 7.5 s |
| `GET /api/delivery-trips/outbound` (ส่งของออก) | 0.6 s | 4.8 s |
| `GET /api/sales/weekly-report` | 0.6 s | 4.0 s |
| `GET /api/sales/my-work` | 0.3 s | 3.2 s |
| `GET /api/tickets` (the งาน list) | 0.3 s | 2.6 s |
| `GET /api/deal-quotations` | 0.3 s | 1.8 s |
| `PATCH /api/notifications/{id}/read` | 0.1 s | 10.5 s |

Two things stand out. `procurement-source` used more server time than any other request in that result, and it is called about seven times as often as the งาน page's own quotation list. The cause is not known yet. Marking a notification as read is a tiny write, yet it is sometimes as slow as the heaviest report. That pattern fits requests waiting for something they share, such as one of the 10 database connections, but it is not proven.

Other forces:
- The repository is public. No customer or employee data, and no real business sizes, may land in it.
- The backend has no query timing at all. The demo data is a handful of rows and cannot be stretched.
- `hr.activity_log` names a person on every row, has no age limit, and takes 80 MB of a database of about 270 MB.
- The server is small (about 3 GB of memory), so a monitoring stack has to earn its place.

## Requirements

**User stories**:
- As the owner, I want to run one command and see the slowest requests and queries so that I know what to fix next.
- As a developer, I want a large made up database and a screen timing script so that I can prove a change is faster before it ships.
- As the owner, I want the request log gone so that the portal stops keeping a record of every click by every person.

**Acceptance criteria**:
- **AC-1**: Every `/api/` request adds to one row per hour, method and endpoint pattern (for example `/api/tickets/{id}`) in `hr.request_timing`. No row holds a person, an email, a record number, a search text or a raw address.
- **AC-2**: Recording never blocks, slows by a database write, or fails the request it describes. When the buffer is full or the database refuses, the timing is dropped and the request still succeeds. The database gets one write a minute at most, plus one at the end of an hour and one at shutdown, however many requests arrive.
- **AC-3**: Rows older than 90 days are deleted by a daily job.
- **AC-4**: `ops/onprem/speed-report.sh` prints, for a chosen number of days, the requests with the most total time and the requests with the slowest p95 (the time 95% of calls stay under), and, since the counters last started, the queries with the most total time, the queries with the slowest average, and the tables with the most rows read by full scans since the previous saved report. It saves the same text to a dated file outside the git folder. Without `--reset` it changes nothing in the database.
- **AC-5**: No value from a query reaches the report. Query text shows placeholders, and the report also masks any quoted text, and any run of 4 or more digits, that is left.
- **AC-6**: `speed-report.sh --reset` saves a report first, asks the person to type a confirmation, then sets only the query counters back to zero. If the report could not be saved, it does not reset. Nothing ever resets by itself.
- **AC-7**: The table `hr.activity_log`, the endpoints `GET /api/activity-log` and `GET /api/activity-log/summary`, and the tabs สรุป and คำขอทั้งหมด are gone. The tabs การดำเนินการ and ระบบและข้อผิดพลาด show the same rows as before to the same people, and any other use of the admin flag works as before.
- **AC-8**: One command builds a local database named `glr_speed` with made up data. Sales data, notifications, attendance and logs are at 10 times the given row counts. Staff, factories, price lists and settings are at 1 times. Running it twice gives the same rows, with the same dates counted back from the day of the run. `hr.activity_log`, `hr.request_timing`, the session tables and the Flyway history are not filled.
- **AC-9**: The command refuses any host that is not this computer and any database name other than `glr_speed`. It builds the backend's database address itself and ignores any `SPRING_DATASOURCE_*` value already set on the computer.
- **AC-10**: Without the private counts file, the command works from rounded made up sizes in the repository. The private file is ignored by git.
- **AC-11**: One command times each screen in the list below, at wifi and phone speed, and prints the browser time, the server time of each request the screen sends, and whether the target is met.
- **AC-12**: `docs/performance-baseline.md` holds a before number for every screen in the list, measured on `glr_speed` built from the private counts file. It says so, and neither it nor the timing output shows a row count.

**Screens to time** (person in brackets):
1. First open after sign in, and a second visit (sales)
2. The งาน list (sales, CEO)
3. One งาน page (its sales rep)
4. The ใบเสนอราคา list (sales)
5. การรับเงิน (account)
6. การขนส่ง: นำของเข้า, ส่งของออก and รายงานขนส่ง (import)
7. The งาน picker on a new quotation and on a new price request (sales)
8. The overviews for CEO, manager, sales and import

## Options considered

### Option 1: Small pieces on what already runs

Reuse the filter and background writer that feed the request log, but write nameless hourly totals. Turn on `pg_stat_statements` (a counter for queries that ships with Postgres). Read both with a shell script. Use Playwright, already installed, for the browser times.

**Pros**:
- No new service to run, patch or pay for.
- Less personal data stored than today.

**Cons**:
- No graphs and no alerts. Someone has to run the script.
- Hourly totals cannot show one single slow request, and p95 is a range, not an exact number.

### Option 2: Micrometer with Prometheus and Grafana

Publish metrics from Spring Boot, collect them in Prometheus and draw them in Grafana.

**Pros**:
- Graphs, history and alerts, and an industry standard.

**Cons**:
- Two more containers on a server with about 3 GB of memory, one more sign in to protect, and someone to look after them. Too much for one small team and one backend.

### Option 3: Keep the request log and only read it

Add an age limit and a report over `hr.activity_log`.

**Pros**:
- The least code. Times for single requests stay available.

**Cons**:
- Keeps a record of every click per person, which the owner no longer wants.
- Grouping raw addresses by pattern is guesswork each time the report runs.

### Option 4: A hosted monitoring service

Send traces to an outside product.

**Pros**:
- The richest view, with query and request linked.

**Cons**:
- A monthly cost, and request details of an HR and payroll system leave the company.

## Decision

**Chosen option**: Option 1: Small pieces on what already runs

Record nameless hourly request totals in Postgres, turn on `pg_stat_statements`, read both with one script on the server, and prove each change locally on a made up database at 10 times the size.

**Implementation skills**: `playwright-best-practices` (vendored, `.agents/skills/playwright-best-practices/`)

Decisions made here, with the runner up:

| Decision | Pick | Why | Runner up |
|---|---|---|---|
| Where the filter sits | Right after `CorrelationIdFilter`, before sign in checks | The number then includes loading the session and the person, which every request pays | Where the log filter sits today, which misses that time |
| Endpoint name | Spring's matched pattern, else `(unmatched)` | Exact, and can never hold a record number | Cutting numbers out of the address |
| How slowness is stored | Counts per time band | Bands from many hours add up correctly, averages of p95 do not | One row per request |
| Who writes | A background thread that keeps the totals in memory and writes them every 60 seconds | Writing each small batch, as the old log does, means about one write per request on the same 10 connections we suspect are the bottleneck | A frequent `@Scheduled` job, which would add a row to `hr.app_event` on every run |
| Turning on query stats | Server setting in `docker-compose.yml`, extension by a runbook command | Local and CI databases need no change | A Flyway migration |
| Dropping the old table | One release after the code stops using it | The previous backend still works if you roll back | Same release |
| Test data language | SQL, run by a Node script | Fast for large tables, and Node runs on every team computer | Creating rows through the API, far too slow |

## Rationale

The question is "what should we fix next, and did the fix work", asked a few times a month by one or two people. A script answers that. Graphs and alerts (Option 2) would cost memory and care on a small server without changing what gets fixed. Option 4 fails on privacy for a payroll system.

The owner's wish to drop the request log settles Option 3. It also makes the result better: the new table answers the speed question with no personal data, so it needs no access rule beyond access to the server.

Production numbers and the local test do different jobs. Production shows which screens hurt real people. The local run shows whether a change holds at 10 times the data, before anyone feels it. Neither can replace the other. The browser run stays out of CI because shared machines vary too much for a 1 second limit.

## Feature design

**Data model sketch**: one new table, one dropped table.

`hr.request_timing`

| Column | Type | Rule |
|---|---|---|
| `hour_at` | timestamptz | start of the hour, key part 1 |
| `method` | text | key part 2 |
| `route` | text | endpoint pattern or `(unmatched)`, key part 3 |
| `calls` | integer | not null |
| `errors` | integer | status 500 and up, not null |
| `total_ms` | bigint | not null |
| `max_ms` | integer | not null |
| `le_100`, `le_250`, `le_500`, `le_1000`, `le_2000`, `le_5000`, `le_10000`, `over_10000` | integer | calls in that band only, default 0, not null |

Primary key (`hour_at`, `method`, `route`). No other index: the report and the clean up both filter by `hour_at`. No link to any other table.

`hr.activity_log` is dropped one release later (see Migration plan). `hr.audit_log` and `hr.app_event` do not change.

**API surface**:

| Endpoint | Method | Change |
|---|---|---|
| `/api/activity-log` | GET | removed |
| `/api/activity-log/summary` | GET | removed |
| `/api/activity-log/audit` | GET | unchanged, admin flag only |
| `/api/activity-log/events` | GET | unchanged, admin flag only |

No endpoint is added. Request timings are read on the server only.

**Commands**:

| Command | Where | Inputs | Result |
|---|---|---|---|
| `ops/onprem/speed-report.sh` | production server | `--days N` (default 14), `--reset` | report on screen and in `~/speed-reports/` |
| `npm run speed:db` | `frontend/` | standard `PG*` variables, optional private counts file | fresh `glr_speed` |
| `npm run speed:time` | `frontend/` | optional screen name | table on screen and in `frontend/speed-results/` (ignored by git) |

**Value sourcing**:

| Action | Value | Source |
|---|---|---|
| Record a request | `route` | `HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE` read after the request. Empty, or a pattern that does not start with `/api/` (Spring answers unknown addresses with `/**`), becomes `(unmatched)` |
| Record a request | `errors` | response status 500 and up, or an exception that escapes the filter chain (the status still reads 200 then) |
| Record a request | duration | `System.nanoTime()` before and after the filter chain |
| Record a request | `hour_at` | the time the request started, cut to the hour |
| Report requests | p95 | the band where the running total passes 95% of `calls`, shown as "under 5 s". For the last band, show `max_ms` |
| Report requests | average | `total_ms` / `calls` |
| Report requests | order and length | top 15 per list. The p95 list needs at least 20 calls in the window, and ties go to the larger `total_ms` |
| Report queries | order and length | top 15 per list. The slowest average list needs at least 20 calls, and ties go to the larger total time |
| Report queries | text, calls, total and mean time | `pg_stat_statements`, for the `hris` database only |
| Report queries | "counting since" | `pg_stat_statements_info.stats_reset` |
| Report tables | rows read by full scans | `pg_stat_user_tables.seq_tup_read` minus the raw figure kept in the previous saved report. The first report, or a figure that went down, shows the plain total |
| Report tables | "counting since" | `pg_stat_database.stats_reset` for `hris` (a clean restart keeps these counters, so the start time would be wrong) |
| Build the test database | target rows per table | the counts file times 10 or times 1, by the growth list in the script |
| Build the test database | counts file | `frontend/scripts/speed/counts.private.txt` (the output of `ops/onprem/counts.sql`), else `counts.default.txt`. The run says which file it used, never the counts |
| Build the test database | names, amounts, dates | made from the row number, such as "ลูกค้าทดสอบ 00001". Dates count back from the day of the run, so "this week" and "this month" always hold the same amount of work |
| Build the test database | who owns the งาน | `demo.sales` gets 10 times what the busiest real rep holds, and the rest is spread over made up reps in the team of `demo.salesmanager`. The busiest rep's number is one extra line in `counts.sql` (a number, no name) |
| Time a screen | sign in | the demo accounts in `frontend/e2e-real/helpers/accounts.js` |
| Time a screen | browser time | from the start action until the ready sign, both in the table below |
| Time a screen | server time | each GET the screen sent, sent again 5 times without the slow network, middle value |
| Time a screen | pass or fail | middle of 5 runs, at most 1,000 ms on wifi and 2,000 ms on phone |

**How each screen is timed**:

| Screen | Person | Start action | Ready when |
|---|---|---|---|
| First open | `sales` | open the portal address, already signed in, nothing cached | the overview shows its first figure |
| Second visit | `sales` | the same, with the files from the first open still cached | the same |
| The งาน list | `sales`, `ceo` | open the address | first row |
| One งาน page | `sales` | open the งาน of `demo.sales` with the most quotations (lowest number on a tie) | the header and the open tab show data |
| The ใบเสนอราคา list | `sales` | open the address | first row |
| การรับเงิน | `account` | open the address | first row |
| การขนส่ง, each of the 3 tabs | `import` | open the address of that tab | first row |
| The งาน picker, new quotation and new price request | `sales` | click the picker on a loaded form | first choice |
| The overviews | `ceo`, `sales_manager`, `sales`, `import` | open the address | first figure |

"Ready" also means nothing on the page still has `aria-busy="true"` and no `Skeleton` is left. Sign in itself is not timed. Each run starts in a fresh browser window that is already signed in. One warm up run per screen is thrown away, then 5 are measured.

**Local setup for the browser run**:
- Build with `VITE_SELF_SERVICE_ONLY=false`, `VITE_USE_MOCKS=false` and an empty `VITE_API_BASE_URL`. Without the first, the sales screens are not in the build at all.
- Serve the build with `vite preview` on `http://127.0.0.1:4174`, sending `/api` to the local backend.
- Start the backend on `glr_speed` with `http://127.0.0.1:4174` added to the allowed origins in `start-e2e-backend.mjs`. Without it, sign in is refused.
- Send the built files with the same `Cache-Control` headers as production. Read those headers once from the live site and write them in the preview setup. Feature 45 changes both together, so the second visit can be compared.

**Network settings for the browser run** (fixed, so numbers stay comparable):

| Setting | Wifi | Phone |
|---|---|---|
| Delay per request | 250 ms | 350 ms |
| Download / upload | 50 / 20 Mbps | 10 / 5 Mbps |
| Processor | normal | 4 times slower |
| Screen | 1440 × 900 | 390 × 844 |

The 250 ms stands in for the real path through two outside networks, which takes 0.2 to 0.3 seconds. Without it, a local run would look better than real life.

**Key invariants**:
- A timing row can never point to a person or a record.
- Measuring must never break or hold up a request.
- The band counts of a row always add up to `calls`.
- The test database script can never touch a database on another computer, or one with another name.
- The browser run uses the production build, never the dev server or mock mode.

**Security model**: `hr.request_timing` and the report are for people with server access. No portal role can read them. The report and the real row counts stay out of git. The admin flag check (`ActivityLogRepository.isAdmin`) stays, because the remaining two tabs and `EmployeeSignatureService` depend on it.

**Edge cases**:
- Downloads, uploads and PDFs count like any other request, so they can top the list. That is right, they are slow.
- A request refused at sign in shows as `(unmatched)`, as does an unknown address.
- A normal backend stop writes out what is in memory. A crash loses at most about a minute of timings.
- A failed write logs its first warning and then every 1,000th, like the buffer warning today. Warnings land in `hr.app_event`, so a database problem must not fill that table.
- If `pg_stat_statements` is not on, the report says so in that section, prints the rest, and refuses `--reset`.
- A Postgres crash clears its counters. The report prints when counting began, so a short window is never mistaken for a quiet one.
- `--reset` never clears the table counters, because Postgres uses them to decide when to clean up tables. Comparing with the last saved report shows the change instead.
- If a table in the counts file has more than 1,000 rows and the script has no rule for it, the script names it at the end.

**Configuration required**:
- `db` service in `ops/onprem/docker-compose.yml`: start Postgres with `shared_preload_libraries=pg_stat_statements`, `pg_stat_statements.max=10000` and `pg_stat_statements.track_utility=off`.
- No new secret or environment variable.

**Critical test scenarios**:
- Two calls to different งาน in one hour give one row with `calls` 2 and a pattern as the route, verifies **AC-1**
- The repository throws while writing and the request still returns its normal answer, verifies **AC-2**
- The clean up deletes a row 91 days old and keeps one 89 days old, verifies **AC-3**
- A person without the admin flag is refused on the two remaining tabs, and one with it sees the same rows (revise `ActivityLogAuthzIntegrationTest`, do not add a new class), verifies **AC-7**
- The database script refuses a remote host and another database name before it connects, and a leftover `SPRING_DATASOURCE_URL` that points elsewhere is not used, verifies **AC-9**

## Build plan

Built as a Tracer Bullet: one thin line from a real request to a printed number first, then each part grows.

1. Add the migration for `hr.request_timing` (next free number on `origin/develop`), satisfies **AC-1**
2. Add a timing filter with `@Order(Ordered.HIGHEST_PRECEDENCE + 1)`, and a recorder that follows the queue and thread shape of `ActivityLogRecorder` but keeps hourly totals in memory and writes every 60 seconds in a plain loop. Write with `INSERT … ON CONFLICT … DO UPDATE` in key order, satisfies **AC-1**, **AC-2**
3. Write `speed-report.sh` with the request section only, and show it printing a real local request, satisfies **AC-4**
4. Add the daily clean up job, satisfies **AC-3**
5. Turn on `pg_stat_statements` in the production compose file. Add the query and table sections, the masking, `--reset`, and the runbook text in `ops/onprem/README.md`, satisfies **AC-4**, **AC-5**, **AC-6**
6. Remove `ActivityLogFilter`, `ActivityLogRecorder`, the two endpoints, their DTOs and queries, the methods in `hrApi.js` and `mockApi.js`, and the two tabs on desktop and phone (including the phone's มุมมองอื่น list). Both sizes open on การดำเนินการ, and the subtitle no longer says who used the portal. Keep `ActivityLogRepository` with `isAdmin`, the approval list and the `hr.app_event` queries, since other classes use them. Regenerate the `docs/api/` digests and update the repo map text, satisfies **AC-7**
7. Write `npm run speed:db` for the งาน list's tables only, reusing `reset-e2e-db.mjs` and `start-e2e-backend.mjs`. In order: check the address is safe, check the backend jar is built, recreate the database, start the backend so it runs the migrations, wait for `/actuator/health`, stop it, fill, run `ANALYZE`, satisfies **AC-8**, **AC-9**, **AC-10**
8. Write `npm run speed:time` for the งาน list only, with the local setup above. It starts its own backend and preview server and stops both at the end, satisfies **AC-11**
9. Widen both to every screen in the list, satisfies **AC-8**, **AC-11**
10. Run the full set and write `docs/performance-baseline.md`, with the date, commit, computer and Postgres version, satisfies **AC-12**
11. In a later release, drop `hr.activity_log`, satisfies **AC-7**

## Migration plan

**Strategy**: run the new table alongside, then drop the old one a release later.

**Phases**:
1. Release A: the new table, filter and report go live. The old filter, endpoints and tabs go away. `hr.activity_log` stays but nothing writes to it. The database container is recreated once for `pg_stat_statements`, which stops the portal briefly, so do it at a quiet hour after a fresh backup. Then run `CREATE EXTENSION pg_stat_statements;` once.
2. Check for about a week that timings arrive and the report reads well.
3. Release B: a migration drops `hr.activity_log`. Before it runs, the deployer confirms with the owner that the old rows can go, because this cannot be undone.

**Rollback**: in phase 1, put the previous image back. It still finds its table and works as before. The compose setting can stay or go without harm. After phase 3, an older image still answers requests but logs a warning for each batch it cannot write, and the old rows exist only in backups, which expire after 30 days.

**Risks**:
- The runbook says a release should not remove an endpoint the old website uses. During the minutes between backend and website, the two old tabs fail for the few people with the admin flag. Nobody else is affected.
- Old and new numbers do not compare exactly, because the new filter also counts sign in checks. Use the table in Context as a guide, and take a fresh baseline after release A.

## Consequences

**Positive**:
- Every later speed feature has a number to beat and a way to prove it.
- The portal stores less about its staff than it does today.
- The database stops growing by a row per click.

**Negative / tradeoffs**:
- You can no longer answer "who opened this page" or "when did this person last use the portal". Only actions that write to `hr.audit_log` can be traced to a person.
- Nobody is told when the portal gets slow. Someone has to run the report.
- The fill script must follow the schema. A new required column on a filled table breaks it until someone updates it.
- `pg_stat_statements` uses a little memory and processor time on every query.

**Neutral**:
- Local computers run Postgres 16 and production runs 17. Compare before and after on the same computer, not across the two.
- Made up data is more even than real data, so production numbers still have the last word.

## Follow-up

- [ ] Find out why `GET /api/tickets/{id}/procurement-source` is called so often and fix it. It had the largest total in the production numbers. Reading the page did not show a loop, so it needs reproducing first.
- [ ] After that fix, check whether light requests are still slow at times. If so, look at waiting for database connections.
- [ ] Measure feature 52 (ส่งของออก) again before building it. Two indexes (V284) and turning off JIT landed on `develop` on 2026-12-15, after some or all of the reads that the scope quotes.
- [ ] Postgres's own row estimates on production were near zero on 2026-12-16, which means its counters were cleared recently. Check whether the database stopped uncleanly.
- [x] Correct the first line of feature 44 in the scope: request times were already recorded.
