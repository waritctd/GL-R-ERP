# Speed baseline: the numbers before the speed work

Every speed feature in [the performance scope](scope/performance.md) is judged against this page. Measured with `npm run speed:time` on the local `glr_speed` database, which held made up data built from the private counts file: sales data, notifications, attendance and logs at **10 times the real production sizes**, and staff, factories, price lists and settings at their real size. The sizes themselves are not written here, because this repository is public.

| | |
|---|---|
| Date | 2026-12-16 |
| Commit | `881cb9426`, plus the test database scripts that landed with this page |
| Computer | AMD Ryzen 5 5600 (6 cores), 16 GB of memory, Windows 11 |
| Postgres | 16.15, default settings |
| Runs | one warm up thrown away, then the middle of 5 |
| Targets | 1,000 ms on wifi, 2,000 ms on a phone |

## Browser times

The time from opening the address until the first row or figure shows and nothing is still loading.

| Screen | Person | Wifi | Phone | Target |
|---|---|---|---|---|
| First open (the sales overview) | sales | 4,008 ms | 7,408 ms | missed |
| Second visit | sales | 3,980 ms | 7,200 ms | missed |
| The งาน list | sales | 3,375 ms | 7,432 ms | missed |
| The งาน list | ceo | 5,512 ms | 14,513 ms | missed |
| One งาน page | sales | 4,896 ms | 7,418 ms | missed |
| The ใบเสนอราคา list | sales | 4,997 ms | 13,675 ms | missed |
| การรับเงิน | account | 3,545 ms | 5,848 ms | missed |
| การขนส่ง, นำของเข้า | import | 3,534 ms | 13,032 ms | missed |
| การขนส่ง, ส่งของออก | ceo | 4,119 ms | 6,275 ms | missed |
| การขนส่ง, รายงานขนส่ง | ceo | 3,849 ms | 5,472 ms | missed |
| The งาน picker, new quotation | sales | 70 ms | 423 ms | met |
| The งาน picker, new price request | sales | 464 ms | 1,232 ms | met |
| The overview | ceo | 3,570 ms | 6,862 ms | missed |
| The overview | sales_manager | 3,831 ms | 6,305 ms | missed |
| The overview | import | 12,435 ms | 18,809 ms | missed |

## The slowest requests behind them

Server time only, sent straight to the backend with no slow network. Where a request serves several screens, this is its slowest.

| Request | Server time | Screen |
|---|---|---|
| `GET /api/delivery-trips/outbound?view=TODO` | 1,573 ms | ส่งของออก |
| `GET /api/delivery-requests/report` | 960 ms | รายงานขนส่ง |
| `GET /api/dashboard/summary` | 827 ms | every screen except the pickers |
| `GET /api/delivery-trips/home` | 766 ms | ส่งของออก, รายงานขนส่ง, การรับเงิน |
| `GET /api/sales/team-board` | 379 ms | the งาน list for the ceo |
| `GET /api/commissions/pending-approval` | 345 ms | the ceo and manager overviews |
| `GET /api/sales/team-overview` | 260 ms | the ceo overview |
| `GET /api/sales/weekly-report` | 254 ms | the manager and sales overviews |
| `GET /api/deal-quotations` | 212 ms | the ใบเสนอราคา list |
| `GET /api/shipment-rounds` | 169 ms | การขนส่ง |

## What stands out

- **A second visit is no faster than the first.** Browsers are told to check every file again on each visit. This is feature 45.
- **The import overview is the slowest screen.** It sends one `GET /api/tickets/{id}/import-requests` per งาน. Each takes about 4 ms on the server, so nearly all of the wait is the number of requests.
- **Most screens spend more time on trips than on the server.** Requests that answer in a few milliseconds still wait 250 or 350 ms each, and many wait for an earlier one to finish.
- **Long lists are hard on a phone.** The งาน list for the ceo, the ใบเสนอราคา list and นำของเข้า take 13 to 15 seconds there, with little server time behind it.
- **The header figures cost something on every screen.** `GET /api/dashboard/summary` runs on all of them.

## How to read it

- Compare runs on the same computer only. Production runs Postgres 17 on a smaller server, so its server times are higher.
- The wifi setting adds 250 ms to each request and the phone setting 350 ms, to stand in for the real path to the office server. The phone also gets a processor 4 times slower.
- The local preview talks HTTP/1.1, which sends at most 6 requests at a time. The live site may use HTTP/2, so screens with many requests can do better there.
- The picker times start at the click, on a form that has finished loading. The wait for that form is not in them.
- The `import` role cannot read ส่งของออก or รายงานขนส่ง, so the ceo opens those two. Spec 0025 names import for all three tabs.
- A few small sales tables, such as delivery events and shipment documents, are left empty.

To measure again, build the backend jar, then run these in `frontend/`:

```bash
npm run speed:db
npm run speed:time
```
