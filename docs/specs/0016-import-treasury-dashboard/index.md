# 0016. Import treasury: bank debt, factory payments, forward contracts, rates, price files

**Date**: 2026-12-09
**Status**: In Progress

## Summary

The import team pays factories and banks every day, and today they read the numbers from emails and spreadsheets. Problem request 122 asks the portal to show them in one place: KBank debt due dates, the trust receipt (TR) limit left, factory invoices due in the next 7 days, forward contract limits used and left in USD and EUR, KBank and UOB exchange rates with a trend, and a file box for each factory's latest price list and sales conditions. This spec builds that as one new page, การเงินนำเข้า, with short cards on the import dashboard, in five slices that each run from the database to the screen. Bank files are uploaded by the team and read by the portal. Exchange rates are read from the bank web pages.

## Structure

Directory spec. This file is the build spec. The reasoning, the options and the code map are in [rationale.md](rationale.md).

## Requirements

Rulings made by the owner on 2026-12-09. Do not reopen them.

- R1. Bank numbers (items 1, 2, 4) come from files the import team uploads. The portal reads the file. It does not read any mailbox.
- R2. KBank and UOB rates (item 5) are read from the banks' public rate pages by the server. There is a typed fallback (see AC-19), because a page can change without notice.
- R3. The import role (`ImportStaff`, role `import`) changes data. The CEO and accounting (role `account`) see everything read only. Every other role sees nothing and gets 403 from every endpoint of this spec.
- R4. Supplier invoices are typed by import, one by one. Each factory has one credit days number. The due date fills from invoice date plus credit days and import may change it on one invoice.
- R5. Price list and conditions files are kept per factory, newest first, with history. This is separate from the Excel price import into the catalogue (`/price-import`), which stays as it is.
- R6. The six groups show as short cards on the import dashboard `/` and in full on one new page, การเงินนำเข้า, under the งานนำเข้า menu. CEO and accounting reach the page the same way.
- R7. Due items show on the dashboard (within 7 days highlighted, overdue in red). In addition, 3 days before each due date the import team gets a bell notice and an email.
- R8. Public repo. No real bank file, account number, contract number, limit or balance is committed. Fixtures and screenshots use made up values only.

**User stories**

- As an import buyer, I want to see this morning which bank debts and factory invoices fall due this week, so I can arrange the money before the due date.
- As an import buyer, I want to see how much TR and forward contract limit is left, so I know whether I can open the next order.
- As an import buyer, I want today's KBank and UOB rates and their trend, so I can choose when to pay in USD or EUR.
- As an import buyer, I want each factory's latest price list and conditions in one place, so I stop searching old emails.
- As the CEO or accounting, I want to see the same numbers without asking import.

**Acceptance criteria**

Slice T1, factory files (item 6)
- AC-1. On การเงินนำเข้า, tab ไฟล์ราคาโรงงาน lists every factory from `price_catalog.factories`. Each row shows the newest price list file and the newest conditions file with upload date (Buddhist era) and who uploaded.
- AC-2. Import can upload a file to a factory as price list or conditions, with an optional short note and an optional valid from date. PDF, Excel (`.xlsx`, `.xls`), Word (`.docx`) and images are accepted, up to the shared 10 MB cap. Anything else is refused with a Thai message.
- AC-3. Opening a factory shows all its files, newest first, each downloadable. Import can remove a file. A removed file is hidden from lists but its row is kept with who and when.
- AC-4. CEO and accounting can open and download but see no upload or remove control, and the backend refuses those calls with 403. Sales, warehouse, QC, HR and employees get 403 on every call and see no menu item.

Slice T2, factory payments (item 3)
- AC-5. Import can set a credit days number (0 to 365, or empty) on each factory. Empty means the factory gives no credit.
- AC-6. Import can add a supplier invoice: factory, invoice number, invoice date, amount, currency, optional shipment round, optional file, optional note. The due date fills as invoice date plus the factory's credit days and import may change it before saving. A factory with no credit days needs a typed due date.
- AC-7. The same invoice number twice for one factory is refused, unless the first was cancelled.
- AC-8. Tab จ่ายโรงงาน lists unpaid invoices sorted by due date, nearest first. Overdue rows are red, rows due within 7 days are highlighted. A filter shows paid ones too.
- AC-9. Import can mark an invoice paid with a paid date, and undo it. Import can cancel an invoice with a reason. Who and when is kept for each.
- AC-10. The import dashboard card จ่ายโรงงาน 7 วัน shows the count and an estimated baht total (at today's UOB selling TT) of unpaid invoices due within 7 days (overdue included), and opens the tab; if any currency has no rate it shows the totals per currency instead. (Changed 2026-12-10 by the approved redesign.)

Slice T3, KBank debt and TR limit (items 1, 2)
- AC-11. Import uploads the KBank daily debt file on tab หนี้ธนาคาร. The portal reads every debt line (reference, kind, currency, amount, due date) and the TR limit (limit, used, left) and shows them. The file is kept and downloadable.
- AC-12. A file the portal cannot read is refused with a Thai message that names the first problem (missing column, row number). Nothing from that file is saved except the failed upload row.
- AC-13. The tab and the dashboard show the newest file's data, with its report date. When the newest report date is before today (Bangkok) the screen says the file for today is not uploaded yet. Uploading a second file for the same report date replaces the first as the current one; the earlier upload stays in the history.
- AC-14. Dashboard cards: หนี้ KBank ครบกำหนด 7 วัน (count, total, nearest due date) and วงเงิน TR คงเหลือ (left and percent used).

Slice T4, forward contracts (item 4)
- AC-15. Import uploads the bank's forward contract report on tab Forward. The portal reads the limit, used and left per currency, USD and EUR shown apart, plus the open contracts with their maturity dates. Same refuse, keep and newest rules as AC-12 and AC-13.
- AC-16. Dashboard card Forward คงเหลือ shows left in USD and left in EUR with the report date.

Shared reminder (built in T2, extended in T3 and T4)
- AC-17. Every morning at 07:30 Bangkok, for each unpaid supplier invoice, each debt line in the newest KBank file, and each open forward contract whose due or maturity date is exactly 3 days away (calendar days), every active employee with role `import` gets one bell notice and one email. The same item and due date never notifies twice, even when the job runs again or a new file repeats the line. A due date moved later notifies again for the new date.

Slice T5, exchange rates (item 5)
- AC-18. On weekdays the server reads the KBank and UOB rate pages at 09:00, 12:00 and 15:00 Bangkok and stores, per bank, currency (USD, EUR) and day, the buying and selling transfer (TT) rates and the time read. The last read of the day wins. Import can also press อัปเดตตอนนี้ (at most once per 10 minutes).
- AC-19. When a read fails or returns a number outside a sane band (more than 10 percent from the last stored rate), nothing is stored for that bank, the tab says which bank failed and when, and import may type the rate for today by hand. A typed rate is marked as typed. CEO and accounting stay read only.
- AC-20. Tab อัตราแลกเปลี่ยน shows today's rates per bank and a line chart of the selling rate over 30 or 90 days, USD and EUR, KBank and UOB. The dashboard card shows today's selling rates and the change from the previous day.

## Decision

Build one feature area, `import treasury`, in five slices, in this order. Each slice is its own branch from `origin/develop`, shown working in the real app, then pushed.

| Slice | Request items | Migration | Waits for |
|---|---|---|---|
| T1 | 6, factory files, plus the new page, the menu item, the policy class | yes | nothing |
| T2 | 3, credit days, supplier invoices, reminder job | yes | T1 |
| T3 | 1 and 2, KBank debt file and TR limit | yes | a sample KBank file from the requester (Q1) |
| T4 | 4, forward contract report | yes | a sample forward report (Q1) |
| T5 | 5, KBank and UOB rates and trend | yes | the page check in T5 step 1 |

The orchestrator's order holds. T1 goes first because it is the smallest slice that stands up every shared piece (page, tabs, policy, dashboard card) without waiting for anything. T3 and T4 cannot start until the requester sends one real file each, privately; if a file arrives early, T3 may jump ahead of T2. T5 goes last because reading bank pages is the riskiest part.

**Implementation skills**: none beyond the project workflow skills.

## Feature design

### Data model

All new tables live in the `sales` schema, next to the shipment rounds. Money is `NUMERIC(16,2)`, rates `NUMERIC(12,6)`, both read as `BigDecimal` with `HALF_UP`. Dates are `DATE` in Bangkok, times `TIMESTAMPTZ`.

| Table | Columns | Rules |
|---|---|---|
| `price_catalog.factories` (exists) | add `credit_days INT NULL` | `CHECK (credit_days BETWEEN 0 AND 365)`. Use this table, not the legacy `sales.factory_config`, because shipment rounds already point here. |
| `sales.factory_file` (T1) | `factory_file_id` PK, `factory_id` FK factories, `kind` (`PRICE_LIST`, `CONDITIONS`), `attachment_id` FK `hr.file_attachment`, `note` TEXT NULL, `valid_from` DATE NULL, `uploaded_by` FK employee, `uploaded_at`, `removed_by` NULL, `removed_at` NULL | index (`factory_id`, `kind`, `uploaded_at` DESC) where `removed_at IS NULL` |
| `sales.supplier_invoice` (T2) | `supplier_invoice_id` PK, `factory_id` FK, `invoice_no`, `invoice_date`, `amount` > 0, `currency` CHAR(3), `credit_days` INT NULL (copied when saved), `due_date` NOT NULL, `shipment_round_id` NULL FK, `attachment_id` NULL, `note` NULL, `paid_on` NULL, `paid_by` NULL, `paid_marked_at` NULL, `cancelled_at` NULL, `cancelled_by` NULL, `cancel_reason` NULL, `created_by`, `created_at`, `updated_by`, `updated_at` | unique (`factory_id`, lower(`invoice_no`)) where `cancelled_at IS NULL`; `due_date >= invoice_date`; index on `due_date` where unpaid and not cancelled |
| `sales.bank_file_upload` (T3) | `bank_file_upload_id` PK, `kind` (`KBANK_DEBT`, `FORWARD_REPORT`), `bank` (`KBANK`, `UOB`, …), `report_date` DATE, `attachment_id` FK, `status` (`READ`, `FAILED`), `error` TEXT NULL, `uploaded_by`, `uploaded_at` | the current file per `kind` is the newest `READ` row by (`report_date`, `uploaded_at`) |
| `sales.bank_debt_line` (T3) | `bank_debt_line_id` PK, `upload_id` FK, `reference`, `facility` (`TR`, `PN`, `OTHER`, final list from the sample), `currency`, `amount`, `amount_thb` NULL, `start_date` NULL, `due_date` | lines belong to one upload and are never edited |
| `sales.bank_limit` (T3, T4) | `bank_limit_id` PK, `upload_id` FK, `facility` (`TR`, `FORWARD`), `currency`, `limit_amount`, `used_amount`, `left_amount` | one row per facility and currency per upload |
| `sales.forward_contract_line` (T4) | `forward_contract_line_id` PK, `upload_id` FK, `reference`, `currency` (`USD`, `EUR`), `amount`, `used_amount`, `left_amount`, `rate`, `maturity_date` | same as debt lines |
| `sales.treasury_reminder_sent` (T2) | `item_kind` (`SUPPLIER_INVOICE`, `BANK_DEBT`, `FORWARD`), `item_key` TEXT, `due_date`, `sent_at` | PK (`item_kind`, `item_key`, `due_date`). `item_key` is the invoice id, or bank plus reference for file lines, so a line repeated in tomorrow's file keeps its key. |
| `sales.bank_fx_rate` (T5) | `bank_fx_rate_id` PK, `bank` (`KBANK`, `UOB`), `currency` (`USD`, `EUR`), `rate_date`, `buying_tt`, `selling_tt`, `source` (`WEB`, `TYPED`), `read_at`, `typed_by` NULL | unique (`bank`, `currency`, `rate_date`); a web read never overwrites a typed row of the same day |
| `sales.bank_fx_read_log` (T5) | `bank`, `tried_at`, `ok` BOOLEAN, `error` NULL | keep 30 days; feeds the "which bank failed" message |

The column lists for `bank_debt_line`, `bank_limit` and `forward_contract_line` are the target. T3 and T4 confirm them against the sample file and may rename or add a column in their own migration before anything ships. Files are stored with the shared `FileStorageService` (disk, `hr.file_attachment`), domains `factory-file`, `supplier-invoice`, `bank-file`, with a MIME allowlist (the shipment round upload has none; do not copy that).

### API surface

Base `/api/import-treasury`. Every endpoint goes through one new policy class, `auth/ImportTreasuryPolicy`: `canRead` = `import`, `ceo`, `account`; `canWrite` = `import`. Read endpoints return 403 to anyone else, write endpoints return 403 to everyone but import.

| Endpoint | Method | Inputs | Output | Slice |
|---|---|---|---|---|
| `/summary` | GET | none | one object per dashboard card, each null until its slice ships | T1 to T5 |
| `/factories` | GET | none | factories with `creditDays`, newest price list and conditions file | T1 |
| `/factories/{id}/files` | GET | none | all non removed files, newest first | T1 |
| `/factories/{id}/files` | POST multipart | `kind`, `file`, `note?`, `validFrom?` | the file row | T1 |
| `/factory-files/{fileId}` | DELETE | none | 204, sets `removed_*` | T1 |
| `/factory-files/{fileId}/file` | GET | none | the file stream | T1 |
| `/factories/{id}/credit-days` | PUT | `creditDays` int or null | factory | T2 |
| `/supplier-invoices` | GET | `status` (`OPEN`, `PAID`, `ALL`), `factoryId?` | rows with factory name, days to due | T2 |
| `/supplier-invoices` | POST multipart | fields of AC-6, `dueDate?` | row; 409 on duplicate | T2 |
| `/supplier-invoices/{id}` | PATCH | the same fields | row; 409 when paid or cancelled | T2 |
| `/supplier-invoices/{id}/paid` | POST / DELETE | `paidOn` | row | T2 |
| `/supplier-invoices/{id}/cancel` | POST | `reason` (required) | row | T2 |
| `/bank-files` | POST multipart | `kind`, `file` | the upload with lines and limits, or 422 with the Thai reason | T3, T4 |
| `/bank-files` | GET | `kind` | upload history | T3, T4 |
| `/bank-files/current` | GET | `kind` | the current upload with lines and limits | T3, T4 |
| `/bank-files/{id}/file` | GET | none | the file stream | T3, T4 |
| `/fx-rates` | GET | `days` (30 or 90) | today per bank, series per bank and currency, last failure per bank | T5 |
| `/fx-rates` | POST | `bank`, `currency`, `buyingTt`, `sellingTt` | the typed row for today | T5 |
| `/fx-rates/read-now` | POST | none | result per bank; 429 inside 10 minutes | T5 |

Add each method to `hrApi.js` and `mockApi.js` and regenerate both digests in `docs/api/`, per slice.

### Value sourcing

| Action | Value | Source |
|---|---|---|
| Add invoice | due date default | `invoice_date` + `price_catalog.factories.credit_days`; when null, the typed `dueDate` is required |
| Invoice list | days to due | `due_date` minus today in `Asia/Bangkok` |
| Card จ่ายโรงงาน 7 วัน | total per currency | sum of `amount` grouped by `currency`, unpaid and not cancelled, `due_date <= today + 7`; the screen converts to baht at the UOB selling TT for display only. |
| Bank tabs | current data | newest `READ` upload of that kind by (`report_date`, `uploaded_at`) |
| Bank upload | report date | read from the file; if the file carries none, the upload form asks for it (decided when the sample arrives) |
| Card TR | percent used | `used_amount / limit_amount × 100`, 0 decimals, `HALF_UP`; hidden when limit is 0 |
| Reminder | who | active employees with role `import` and an email; bell to all, email only to those with an address |
| Reminder | when | `due_date − 3 days`, job at 07:30 Bangkok, deduped by `treasury_reminder_sent` |
| Rates | number shown | `selling_tt`; `buying_tt` shown beside it on the tab |
| Rate change | change from yesterday | today's `selling_tt` minus the previous stored day of the same bank and currency |
| Rate read | page addresses | config keys `app.import-treasury.fx.kbank-url` and `app.import-treasury.fx.uob-url`, so a moved page needs no release |

### Screen

- Menu: one item การเงินนำเข้า under งานนำเข้า, route `/import-treasury`, shown to import, CEO and accounting. No new top menu item.
- Tabs in this order: หนี้ธนาคาร, จ่ายโรงงาน, Forward, อัตราแลกเปลี่ยน, ไฟล์ราคาโรงงาน. A tab whose slice has not shipped is not shown.
- Import dashboard `/` (`features/dashboard/ImportOverview.jsx`): one row of cards above the existing groups, from `GET /summary`. Each card opens its tab. On a phone the cards stack and each is one tap.
- CEO and accounting: reach the page from the menu. Adding cards to their own dashboards is a follow-up, not in this spec.
- Reuse `components/common` for tables, file upload, empty and error states. The trend chart is a small inline SVG line chart (the frontend has no chart library; do not add one for four lines).

### Key invariants

- A bank upload either saves all its lines and limits or none (one transaction). A failed read saves only the `FAILED` upload row and the file.
- Lines from a bank file are never edited by hand. A wrong file is fixed by uploading a corrected one.
- A paid or cancelled invoice cannot be edited until the paid mark is undone. A cancelled invoice cannot be revived; add a new one.
- A typed rate is never overwritten by a web read on the same day.
- Every reminder for one item and due date is sent at most once.

### Security model

- R3 is enforced in `ImportTreasuryPolicy` on the backend. The mock API mirrors shapes only.
- Bank files can hold account and contract numbers. They are served only through the policy checked download endpoint, never from a public path, and never logged.
- The rate reader sends no cookie or credential to the bank pages, identifies itself with a plain client name, and reads at most 3 times a day plus manual reads capped at one per 10 minutes.
- Nothing in fixtures, tests, screenshots or this spec holds real bank data (R8). The sample files from the requester stay off the repo, for example in the shared notes folder outside the repo, and are deleted once the parser is done.

### Configuration required

- `app.import-treasury.fx.uob-url`: the UOB rate page address (T5). KBank has no address key: its page refuses automated reads (see T5 page check).
- `app.import-treasury.fx.cron`: default `0 0 9,12,15 * * MON-FRI`, zone `Asia/Bangkok` (T5).
- `app.import-treasury.reminder.cron`: default `0 30 7 * * *`, zone `Asia/Bangkok` (T2).
- `app.import-treasury.fx.enabled`: default `true`; `false` on local and test stacks so tests never call a bank.

### Critical test scenarios

- T1: import uploads a price list, CEO downloads it, sales gets 403 on list and download (AC-1, AC-2, AC-4).
- T2: factory with 60 credit days, invoice dated 1 Oct, due date fills 30 Nov; duplicate number refused with 409 (AC-6, AC-7).
- T2: reminder job run twice on the same morning sends one bell and one email (AC-17).
- T3: a made up debt file with a missing column is refused with the row and column named and saves no line (AC-12).
- T3: two uploads for one report date, the second becomes current (AC-13).
- T5: the reader fed a stored made up page response stores the rates; a response 15 percent off the last rate stores nothing and logs the failure (AC-18, AC-19).

## Build plan

Tracer Bullet: each slice runs database, API and screen, shown in the real app before the next starts.

**T1. Factory files and the page shell** (AC-1 to AC-4)
1. Migration: `sales.factory_file`.
2. `auth/ImportTreasuryPolicy` with `canRead` and `canWrite`; controller under `/api/import-treasury`; file endpoints using `FileStorageService.store` with the MIME list of AC-2.
3. `GET /summary` returning an empty object for now.
4. Route `/import-treasury`, menu item, tab ไฟล์ราคาโรงงาน, per factory drawer with history, upload and remove.
5. Mock API, `hrApi.js`, digests. One backend test for the policy (import writes, CEO reads, sales 403).

**T2. Factory payments and reminders** (AC-5 to AC-10, AC-17)
1. Migration: `credit_days` on factories, `sales.supplier_invoice`, `sales.treasury_reminder_sent`.
2. Endpoints for credit days and invoices, with the due date rule and the duplicate rule.
3. `TreasuryReminderJob` (same shape as `paymentreminder/PaymentReminderJob`), using `NotificationService` for the bell and the existing mail path for email. Invoices only for now.
4. Tab จ่ายโรงงาน (list, filter, add and edit form, paid, cancel), credit days edit in the factory row, card จ่ายโรงงาน 7 วัน on `/`.

**T3. KBank debt and TR limit** (AC-11 to AC-14, AC-17)
1. Get the sample file (Q1). Write its made up twin as the test fixture. Record the column layout in `rationale.md`, in made up values.
2. Migration: `sales.bank_file_upload`, `sales.bank_debt_line`, `sales.bank_limit`.
3. `KbankDebtFileReader` on Apache POI (or CSV, per the sample), in the style of `salesboard/receipts/ReceiptFileParser`. Upload endpoint, current and history endpoints.
4. Tab หนี้ธนาคาร (upload, stale warning, lines sorted by due date, TR limit box, history), two cards on `/`.
5. Add debt lines to the reminder job.

**T4. Forward contracts** (AC-15, AC-16, AC-17)
1. Same steps as T3 with the forward report sample: reader, migration for `sales.forward_contract_line`, tab Forward with USD and EUR side by side, card on `/`, maturities in the reminder job.

**T5. Exchange rates** (AC-18 to AC-20)
1. Page check, before any code: fetch each bank's public rate page once from the office server, without a browser. Record whether the numbers are in the HTML or in a JSON call the page makes, and whether the site terms forbid automated reading. If a bank's page needs a full browser or forbids it, stop and ask Ploy (Q3) before building that bank; the typed path still ships.
2. Migration: `sales.bank_fx_rate`, `sales.bank_fx_read_log`.
3. `BankFxReader` per bank on `java.net.http.HttpClient`, scheduled like `pricing/BotFxFetchService`. Add an HTML parser dependency only if the numbers are only in HTML. Sane band check, read log, typed fallback endpoint.
4. Tab อัตราแลกเปลี่ยน with today's table and the 30 or 90 day chart; rate card on `/`.

### T5 page check (done 2026-12-10, before any code)

One plain HTTP GET per page, no browser, no cookie, from the builder's machine. Field names only, no page content kept.

| Bank | Result | Decision |
|---|---|---|
| UOB | The rate board is a public page on `ereport.uob.co.th` (`/UOBWebFrontService/Exchange/FxRateEnNew.jsp`). A plain GET returns server rendered HTML with a table: currency code, then buy sight bill, buy T/T, sell T/T, plus the rate date and update round in a small script block. Page charset is TIS-620 (numbers are ASCII). `robots.txt` on `www.uob.co.th` blocks named tool agents (curl, Wget, Go-http-client, Python-urllib, Scrapy) and allows others outside a few paths; the rate page is not in the blocked paths. The site terms page has no clause on automated reading that we could find. | **Auto.** The reader sends its own client name (never a blocked tool name), at most 3 reads a day plus manual reads. |
| KBank | A plain GET of the foreign exchange page, and of `robots.txt`, returns 403 Access Denied from the bank's edge protection with any client name. The page is open only to a real browser. Getting around that would mean a headless browser or disguising the client, which this spec rules out. | **Manual only** (Q3 assumption). The tab shows KBank as typed by import. The reader class for KBank is not built; `app.import-treasury.fx.kbank-url` is not added. |

Q4 assumption holds: selling T/T decides, buying T/T beside it. UOB also shows a sight bill rate, which is not stored.

## Consequences

- The import team uploads two files every working day. If they skip a day the screen says so (AC-13) instead of showing old numbers as current.
- The file readers are tied to the banks' file layouts. A layout change makes uploads fail with a clear message until the reader is updated. That is a patch, not a data loss.
- Reading bank web pages can break without warning. The typed fallback keeps the tab useful, and the read log shows when it broke.
- `sales.fx_rates` (the CEO's monthly pricing rate) is untouched. The two rate tables serve different jobs; this spec does not feed pricing.
- Several new tables hold sensitive company money data. Production data stays read only to sessions, as always.

## Follow-up

Open questions for Ploy (each has a recommended answer the build uses unless told otherwise):

- Q1. The real KBank debt file and forward report: what format (Excel, CSV or PDF), and can the requester send one of each privately to the builder? Recommended: Excel or CSV, sent off the repo. If only PDF exists, T3 and T4 switch to the typed form plus the file as proof.
- Q2. Is the forward contract report from KBank only, or also from UOB? Recommended: support a `bank` per upload from day one (the table has it), build the reader for the one bank that sends a sample.
- Q3. Reading the KBank and UOB pages: if a page needs a full browser or the site terms forbid automated reading, is typed entry for that bank acceptable? Recommended: yes, typed for that bank, or the Bank of Thailand API already used by `BotFxFetchService` as a reference line.
- Q4. Which rate does the team use to decide, selling TT or another (sight bill, notes)? Recommended: selling TT, with buying TT shown beside it.
- Q5. Should the factory files tab also be readable by the sales manager or pricing? Recommended: no, keep it to import, CEO and accounting until someone asks.
- Q6. Reminder email to the whole import role, or only named people? Recommended: the whole import role.
- Q7. Cards on the CEO and accounting dashboards: later, after the team uses the page for a few weeks.

## Rationale

See [rationale.md](rationale.md).
