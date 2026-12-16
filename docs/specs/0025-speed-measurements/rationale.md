# 0025. Rationale: speed measurements, a 10 times test database, and the end of the request log

The build spec is in [index.md](index.md).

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

## Rationale

The question is "what should we fix next, and did the fix work", asked a few times a month by one or two people. A script answers that. Graphs and alerts (Option 2) would cost memory and care on a small server without changing what gets fixed. Option 4 fails on privacy for a payroll system.

The owner's wish to drop the request log settles Option 3. It also makes the result better: the new table answers the speed question with no personal data, so it needs no access rule beyond access to the server.

Production numbers and the local test do different jobs. Production shows which screens hurt real people. The local run shows whether a change holds at 10 times the data, before anyone feels it. Neither can replace the other. The browser run stays out of CI because shared machines vary too much for a 1 second limit.
