# Speed baseline: the numbers before the speed work

Every speed feature in [the performance scope](scope/performance.md) is judged against this page. Measured with `npm run speed:time` on the local `glr_speed` database, which held made up data at **10 times the real production sizes** (built from the private counts file). The sizes themselves are not written here, because this repository is public.

| | |
|---|---|
| Date | 2026-12-16 |
| Commit | `0ee763191` |
| Computer | AMD Ryzen 5 5600 (6 cores), 16 GB of memory, Windows 11 |
| Postgres | 16.15, default settings |
| Runs | one warm up thrown away, then the middle of 5 |
| Targets | 1,000 ms on wifi, 2,000 ms on a phone |

## Browser times

The time from opening the address until the first row or figure shows and nothing is still loading.

| Screen | Person | Wifi | Phone | Target |
|---|---|---|---|---|
| First open (the sales overview) | sales | 3,977 ms | 7,230 ms | missed |
| Second visit | sales | 3,972 ms | 7,119 ms | missed |
| The งาน list | sales | 3,306 ms | 7,211 ms | missed |
| The งาน list | ceo | 5,290 ms | 13,960 ms | missed |
| One งาน page | sales | 4,906 ms | 7,355 ms | missed |
| The ใบเสนอราคา list | sales | 5,012 ms | 13,706 ms | missed |
| การรับเงิน | account | 3,556 ms | 5,903 ms | missed |
| การขนส่ง, นำของเข้า | import | 3,550 ms | 14,049 ms | missed |
| การขนส่ง, ส่งของออก | ceo | 4,437 ms | 6,596 ms | missed |
| การขนส่ง, รายงานขนส่ง | ceo | 3,769 ms | 5,388 ms | missed |
| The งาน picker, new quotation | sales | 95 ms | 422 ms | met |
| The งาน picker, new price request | sales | 450 ms | 1,227 ms | met |
| The overview | ceo | 3,577 ms | 6,841 ms | missed |
| The overview | sales_manager | 3,828 ms | 6,250 ms | missed |
| The overview | import | 12,461 ms | 18,765 ms | missed |

## The slowest requests behind them

Server time only, sent straight to the backend with no slow network. Where a request serves several screens, this is its slowest.

| Request | Server time | Screen |
|---|---|---|
| `GET /api/delivery-trips/outbound?view=TODO` | 1,561 ms | ส่งของออก |
| `GET /api/delivery-requests/report` | 1,054 ms | รายงานขนส่ง |
| `GET /api/dashboard/summary` | 759 ms | every screen except the pickers |
| `GET /api/delivery-trips/home` | 676 ms | ส่งของออก, รายงานขนส่ง, การรับเงิน |
| `GET /api/sales/team-board` | 378 ms | the งาน list for the ceo |
| `GET /api/commissions/pending-approval` | 324 ms | the ceo and manager overviews |
| `GET /api/sales/team-overview` | 270 ms | the ceo overview |
| `GET /api/sales/weekly-report` | 262 ms | the manager and sales overviews |
| `GET /api/deal-quotations` | 251 ms | the ใบเสนอราคา list |
| `GET /api/shipment-rounds` | 164 ms | การขนส่ง |

## What stands out

- **A second visit is no faster than the first.** Browsers are told to check every file again on each visit. This is feature 45.
- **The import overview is the slowest screen.** It sends one `GET /api/tickets/{id}/import-requests` per งาน. Each takes about 4 ms on the server, so nearly all of the wait is the number of requests.
- **Most screens spend more time on trips than on the server.** Requests that answer in a few milliseconds still wait 250 or 350 ms each, and many wait for an earlier one to finish.
- **Long lists are hard on a phone.** The งาน list for the ceo, the ใบเสนอราคา list and นำของเข้า take 13 to 14 seconds there, with little server time behind it.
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
