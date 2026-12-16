# Scope: Speed and growth

Keep the portal fast as data and features grow. Index: [index.md](index.md).

Owner rulings, 2026-12-16:
- What feels slow: the lists, the first open of the portal, and the dashboards and reports.
- Target: a list or page is usable within about 1 second on office wifi and 2 seconds on a phone.
- It must hold at 10 times today's data.
- Lists load one page at a time (20 to 50 rows), and the server does the search, filters and sorting.

What production showed on 2026-12-16 (sizes and counters only, no rows read): the whole database is about 270 MB, so data size is not the problem yet. The cost is in how some screens ask for data. Feature 52 is the clearest case.

No feature here changes who can see what. Every paged list, count and total keeps the access rules it has today.

## Slice 8: Measure, then the quick wins

### 44. Speed measurements and a 10 times test database · in-progress
Request times are recorded today, but nobody can see them per endpoint, and slow queries are not recorded at all, so a slow screen is only found when someone complains. This gives real numbers, and a local database with made up data at 10 times the size to test against. It also removes the request log, which the owner no longer needs. Spec: [0025](../specs/0025-speed-measurements/index.md)
**Done when:** you can see the slowest requests and queries on production without any customer data in the record, the 10 times database can be rebuilt with one command, and each screen named in this file has a before number.
- [x] Design it (spec): `/architect speed measurements and a 10 times test database`
- [ ] Build it: `/develop speed measurements and a 10 times test database`
  - [x] Request times recorded and printed by the report script (AC-1, AC-2, AC-3, AC-4)
  - [x] Slow queries in the report, with masking and reset (AC-4, AC-5, AC-6)
  - [ ] Request log and its two tabs removed, the table dropped one release later (AC-7). Removed, the table drop is still to come
  - [x] 10 times database and screen timing, first for the งาน list, then every screen (AC-8, AC-9, AC-10, AC-11)
  - [x] Before numbers written down for every screen (AC-12)
- [ ] Verify it: `/check verify speed measurements and a 10 times test database`
- [ ] Test it: `/test speed measurements and a 10 times test database`

### 45. Lighter first open
The built site files never change once released, yet browsers are told to check every one of them again on each visit. The production build also carries made up demo data that only mock mode needs.
**Done when:** a second visit downloads no unchanged file again, the production build holds no demo data, mock mode still works, and a new release still reaches everyone on their next load.
- [ ] Build it: `/develop lighter first open`

### 46. Database indexes for the lookups we really do
Several sales tables have link columns with no index, for example the lines of a delivery record and of a deposit notice. These lookups read the whole table. The tables are small today, so this gains little now and matters as they grow.
**Done when:** on the 10 times database, the slow lookups found by feature 44 use an index, and no index is added that no query uses.
- [ ] Build it: `/develop database indexes for the lookups we really do`

### 52. ส่งของออก works out each round once
For every delivery round, old ones included, this list works out the pieces left to deliver up to three times, and it does all of that once for the rows and again for the counts. On production the two tables behind that sum were each read about 1.25 million times over roughly 29,000 transactions, far more than any other table.
**Done when:** one load of ส่งของออก works out the pieces left at most once per round, rows, groups, counts and order are the same as today, and the time before and after is written down.
- [ ] Build it: `/develop ส่งของออก works out each round once`

## Slice 9: Lists that stay fast

### 47. The งาน list, page by page · needs a decision
The list asks for up to 500 งาน at once with every money figure worked out, far more than fits on a screen. Past 500, the oldest งาน drop out of it. This slice sets the one pattern for paging, search, filters, sorting and counts that the other lists reuse. The hard part is the view with one row per project, which today needs all the rows to build.
**Done when:** the list meets the target at 10 times the data, search finds any งาน the viewer may see however old, counts and chips match the full result and not just the page, and filters survive going back.
- [ ] Design it (spec): `/architect the งาน list, page by page`

### 48. Finding a งาน in a form
The งาน pickers (new quotation, price request, delivery and others) each load the whole งาน list to choose one.
**Done when:** a picker shows recent งาน at once, typing searches all the งาน that person may pick, and no form loads the full list.
- [ ] Build it: `/develop finding a งาน in a form`

### 49. The ใบเสนอราคา list, page by page
This list has no limit at all. It loads every quotation with every product line, so it grows the fastest of all.
**Done when:** the list loads only what a row shows, follows the pattern from feature 47, and meets the target at 10 times the data.
- [ ] Build it: `/develop the ใบเสนอราคา list, page by page`

### 50. การรับเงิน and การขนส่ง, page by page
การรับเงิน stops at 500 rows and says so. On การขนส่ง the report tab already pages, but other lists there load whole or stop at 100 rows. Every list on both screens should page the same way.
**Done when:** every row can be reached by paging or search, the counts and the Excel export still cover the full filtered result, and both meet the target at 10 times the data.
- [ ] Build it: `/develop การรับเงิน and การขนส่ง, page by page`

## Slice 10: Dashboards and reports

### 51. Dashboard figures worked out by the server · needs a decision
The CEO, manager, sales and import overviews download the งาน list and add it up in the browser. Past 500 งาน those figures could also miss rows, not just be slow. The decision owed is which figures are worked out live and which are stored and refreshed.
**Done when:** no overview loads a งาน list to work out a total, the figures match today's on the same data and stay right past 500 งาน, and each overview meets the target at 10 times the data.
- [ ] Design it (spec): `/architect dashboard figures worked out by the server`

## Deferred

Kept so the plan stays honest. Feature 44 will show whether any of these should move up.
- **Opening one งาน with fewer requests**: the page can send around 14 requests and is the largest screen file in the portal. You did not name it as slow, so it waits for numbers.
- **Less work on every request**: each request reads the signed in person again from the database, on purpose, so that a deactivated account stops at once. Any change here must keep that rule · needs a decision · GA
- **A shorter network path**: the portal reaches the office server through two outside networks, and an almost empty answer takes about 0.2 to 0.3 seconds · needs a decision
- **A second backend server**: not needed for 10 times the data. Look at it again when many more people use the portal · needs a decision · GA
