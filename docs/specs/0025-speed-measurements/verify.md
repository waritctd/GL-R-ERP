# Verify: speed measurements and a 10 times test database · spec 0025 · updated 2026-12-16
_Steps derived from spec 0025 acceptance criteria. `/check verify` runs these; `/test` locks the durable ones._

## UI / manual
- [ ] Sign in as a person with the admin flag and open the activity page on desktop and phone → only การดำเนินการ and ระบบและข้อผิดพลาด are there, with rows → AC-7
- [ ] Open the same page as a person without the flag → refused → AC-7
- [ ] Use the portal for two minutes, then read `hr.request_timing` → rows per hour, method and pattern such as `/api/tickets/{id}`, with no name, email, record number or search text → AC-1
- [ ] Open `/api/does-not-exist/123` while signed in → it counts under `(unmatched)`, and 123 appears nowhere → AC-1

## Commands
Local, in `frontend/`, with the backend jar built and Postgres running:
- [ ] `npm run speed:db` → says which counts file it used, ends with "done", never shows a count → AC-8, AC-10
- [ ] Run it again, then compare a few made up rows (`SPD-` codes) → the same rows → AC-8
- [ ] Set the computer's clock or wait a day, then run it again → dates move with the day, and "this week" still holds work → AC-8
- [ ] `PGHOST=10.0.0.5 npm run speed:db` → refused before it connects → AC-9
- [ ] `PGDATABASE=hris npm run speed:db` → refused before it connects → AC-9
- [ ] `SPRING_DATASOURCE_URL=jdbc:postgresql://10.0.0.5/x npm run speed:db` → still fills the local `glr_speed` → AC-9
- [ ] `git check-ignore scripts/speed/counts.private.txt` → prints the path → AC-10
- [ ] `npm run speed:time -- jobs` → wifi and phone time, met or missed, and a server time per request → AC-11
- [ ] `npm run speed:time` → all 15 lines, and nothing left on ports 4174 and 8097 → AC-11
- [ ] `npx vitest run scripts/speed` → passes → AC-9

Backend tests, in `backend/`:
- [ ] `./mvnw -Dtest.fork.count=1 -Dtest='RequestTiming*,ActivityLog*' test` → passes → AC-1, AC-2, AC-3, AC-7

On the server, after the release:
- [ ] Follow "Turning the query counters on" in `ops/onprem/README.md` at a quiet hour → all services up → AC-4
- [ ] `./speed-report.sh` → five lists and a dated file outside the git folder. Run it twice: the table part then counts since the first report → AC-4
- [ ] Read the query text in the report → placeholders only, no quoted text and no run of 4 or more digits → AC-5
- [ ] `./speed-report.sh --reset`, and type something else → nothing is reset. Type `reset` → a report is saved first, then "counting since" moves to now → AC-6

## Acceptance-criteria coverage
- AC-1 request rows and the unmatched step · AC-2 and AC-3 backend tests · AC-4, AC-5, AC-6 server steps · AC-7 the activity page and backend tests. The table itself goes in a later release · AC-8 to AC-10 `speed:db` steps · AC-11 `speed:time` steps · AC-12 read `docs/performance-baseline.md`: 15 rows, says it used the private counts, shows no row count
