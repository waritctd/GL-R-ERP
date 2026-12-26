# 0036. Long lists open on what needs you (boards RQ1 and RQ2)

**Date**: 2026-12-26
**Status**: In Progress

## Summary

About 1,000 งาน and several other long lists overload users. Every list now opens on what still needs the user. Finished items leave the list and fold into one line, opened by quarter or by month. A search always covers every period. Chips are almost gone: status and type become groups inside the list or one line links.

The look is on the design canvas "GL&R Portal Prototype", boards `RQ1-RecentByQuarter-DesktopAndPhone` and `RQ2-LongLists-DesktopAndPhone`, desktop and phone. The owner approved both and asked for the build on 2026-12-26.

This reverses the ruling of 2026-11-16 that งานทั้งหมด always opens on ทั้งหมด. The owner approved that by asking for this build.

The repository is public. This spec holds no งาน numbers, names or amounts.

## Context

Read only checks on production, 2026-12-26:

- `sales.ticket.expected_quarter` is empty on every row, and `created_at` is an import artefact (nearly every row falls in one quarter). Neither can say which quarter a งาน belongs to.
- Every imported delivered งาน has a `sales.delivery_request.invoice_date`.
- `GET /api/tickets` with `fold=project` silently cuts the list at the newest 500 orders by `created_at`, so counts built on it are wrong once there are more.
- The board reads (`SalesBoardRepository`) treat stage `DELIVERED` as open, so hundreds of delivered งาน sit in the last board column.

## Requirements

**The five rules** (both boards):

1. Every list opens on what needs the user.
2. Finished items leave the list and fold into one line, opened by quarter or by month.
3. One row per thing: the latest quotation version (older versions folded), notifications grouped per งาน.
4. About 20 rows, then "ดูอีก". Search covers every period.
5. Almost no chips.

**Acceptance criteria**:

- **AC-1**: The server gives every งาน a finished date (`finishedOn`, a Bangkok calendar date, or null when not finished). One SQL rule, used by the board reads and by the ticket list.
- **AC-2**: A shared quarter stepper shows a label like `Q4/69` and the month range, steps one quarter back or forward, never past the current quarter, and has no whole year view. Phone and desktop.
- **AC-3**: งานทั้งหมด (board, table, phone list) opens on the current calendar quarter, Bangkok time. "This quarter" is every งาน that is not finished (any age) plus every งาน finished in that quarter.
- **AC-4**: งานเก่า is one link with a true count. It lists งาน finished before the selected quarter, grouped by the quarter they finished, newest quarter first, a few rows per group and "ดูอีก".
- **AC-5**: A search covers every period. Results outside the selected quarter show in their own group, "นอกไตรมาสนี้".
- **AC-6**: The ticket list no longer cuts at 500 for the project view. Counts are true.
- **AC-7**: The board keeps one toggle, เฉพาะงานเงียบ. The period chips are gone. พักไว้, พักยาว, เสียงาน and ยกเลิก stay as one line links.
- **AC-8**: ภาพรวมทีมขาย counts only the selected quarter and compares with the quarter before.
- **AC-9**: ใบเสนอราคา shows the latest version per row with older versions folded, opens on this quarter, groups ยังไม่เสร็จ and อนุมัติแล้ว, and keeps cancelled ones as one line at the bottom.
- **AC-10**: ส่งของออก opens on what is not delivered, grouped เลยคิวส่ง, สัปดาห์นี้, ถัดไป, รอใบกำกับ. Delivered rows are one line, opened by quarter.
- **AC-11**: แจ้งเตือน splits ต้องทำ and แจ้งให้ทราบ, groups แจ้งให้ทราบ per งาน, and the bell counts only ต้องทำ.
- **AC-12**: The four HR request lists split รอตัดสิน and ตัดสินแล้ว. Decided ones are grouped by month.
- **AC-13**: No access rule changes. Every new field and filter rides on rows the caller could already read.

## Decision

### Finished date (AC-1)

One SQL expression, `ticket.FinishedRule.finishedOnSql(alias)`:

| The งาน is | `finishedOn` |
|---|---|
| lifecycle `CLOSED_LOST` | Bangkok date of `lost_at`, else of `stage_updated_at` |
| lifecycle `CANCELLED` | Bangkok date of `cancelled_at`, else of `stage_updated_at` |
| lifecycle `COMPLETED`, or stage `DELIVERED` or `CLOSED_PAID` | the latest `delivery_request.invoice_date` of that งาน, else the Bangkok date of `closed_at`, else of `stage_updated_at` |
| anything else (paused ones too) | null, not finished |

Decisions made here, for the owner to confirm:

- **Delivered but not yet paid counts as finished.** The board says so ("ส่งของครบ / ปิดงาน"). The cost: a งาน delivered in an older quarter and still unpaid leaves the board and sits in งานเก่า. Collecting the money stays visible in the finance lists, and such a งาน delivered in the selected quarter still shows on the board with its payment chip.
- **The invoice date wins over the closing date.** The imported closed งาน all carry an import day as closing date, so the closing date would pull them all into the current quarter. A งาน delivered in one quarter and paid in the next therefore stays in the quarter it was delivered.
- A งาน that is reopened, or moved back from delivered, stops being finished by itself, because the rule reads the current lifecycle and stage.

### Quarter (AC-2, AC-3)

Calendar quarters on the Asia/Bangkok clock, written `YYYY-Qn` in the API and `Qn/yy` (Buddhist era, two digits) on screen. `frontend/src/utils/quarter.js` holds the arithmetic, `components/common/QuarterStepper.jsx` the control. `boardFormat.js` keeps `quarterLabel` and `currentQuarter` as re exports so nothing else changes.

### API surface

| Endpoint | Change |
|---|---|
| `GET /api/tickets` | New optional `period=YYYY-Qn` with `periodScope=current` (default: not finished, or finished inside that quarter) or `older` (finished before that quarter). Without `period` nothing is filtered, which is what a search uses. Every row carries `finishedOn`. The response carries `olderCount` when `period` is given: the งาน finished before that quarter that the caller may read, add on orders not counted. With `fold=project` the list is served whole, no 500 cut. |
| `GET /api/sales/team-board`, `GET /api/sales/my-work` | New optional `quarter=YYYY-Qn`. When given, `board` holds the open งาน that are not finished plus those finished inside that quarter, and the response carries `olderFinished` (the board rows left out because they finished earlier). Without it the response is as before, so งานของฉัน does not change. Every `BoardDeal` carries `finishedOn`. |
| `GET /api/sales/team-overview` | New optional `quarter=YYYY-Qn`. Without it the response is as before (the visits page and the table read it that way). With it the per rep rows and the quiet list count only that quarter's board rows. New `quarterStats`: for the selected quarter and the one before, the counts and THB value of งาน finished as delivered or closed, and of งาน lost or cancelled. |

A bad `period`, `periodScope` or `quarter` answers 400 with a Thai message. A quarter after the current one is allowed and simply holds only the unfinished งาน.

### Value sourcing

| Value on screen | Source |
|---|---|
| Quarter label, month range | `utils/quarter.js` from the `YYYY-Qn` key |
| "ไตรมาสนี้ n งาน · กำลังดำเนินการ a · จบแล้ว b" | the rows of the period list: b = rows with `finishedOn`, a = the rest |
| "งานเก่า n งาน" | `olderCount` of the ticket list |
| Group header of งานเก่า (count, value) | the `periodScope=older` rows grouped by the quarter of `finishedOn`; value is the sum of `amountPayable` in THB |
| "ส่งของครบก่อนไตรมาสนี้ n งาน" on the board | `olderFinished` of the board read |
| พักไว้, พักยาว, เสียงาน, ยกเลิก counts | the period list rows by lifecycle (lost and cancelled therefore count the selected quarter) |
| ภาพรวมทีมขาย tiles | งานที่ถืออยู่ and งานเงียบ from the quarter's board rows; ส่งของครบ / ปิดงาน and เสียงาน / ยกเลิก from `quarterStats` |

### Left out on purpose

- **"งานใหม่ในไตรมาสนี้" and "ได้รับใบสั่งซื้อ" on ภาพรวมทีมขาย are not built.** The only source for "new" is `created_at`, which is an import artefact today and would show almost every งาน as new in one quarter. There is no stored date for "order received". Both tiles can be added once a trustworthy date exists.
- The table keeps its phase, movement, lifecycle and signal filters, because other screens link to them. They move behind the existing ตัวกรอง button, so the table opens with the quarter stepper, the งานเก่า link and the search only.
- งานของฉัน (the rep's home board) is not changed here.

### Decided while building slice 2

- **A project is cut as one row.** A root order with add-on orders folds into one project. Its finished date is the latest finished date of the orders that count (the open ones, else all of them), and it is empty while any of those still has work to do. So a delivered root with an open add-on stays in every quarter and never shows under งานเก่า. The board and the list use the same rule (`FinishedRule.ofProject`).
- **`olderCount` follows the list it comes with.** With `fold=project` it counts the folded rows of that same request that finished before the quarter. Without the fold it counts orders, in SQL.
- **A board column shows 8 cards, then "ดูอีก n งาน".** The artboard draws 3, which is the drawing's size, not a rule. Rule 4 of the boards (about 20 rows, then more) is met by the table's pages and the phone list's "ดูอีก".
- **Search on the board** filters the cards of the quarter and, under the board, lists the งาน that match but are not on it ("ไม่อยู่บนบอร์ดนี้ n งาน · แสดงเพราะตรงกับคำค้นหา"), up to 20, then a link to the table.
- **Search in the table** reads every period and shows two groups, in the quarter and outside it.
- **A movement filter reads every period.** A week chip or a custom date range (the dashboard's team movement links) asks what moved in those days, whenever the งาน finished, so the quarter is not applied and the stepper gives way to one line that says so.
- **พักไว้, พักยาว, เสียงาน, ยกเลิก counts follow the quarter.** Paused งาน are never finished, so they show in every quarter. Lost and cancelled ones count in the quarter they ended.
- **ภาพรวมทีม under the table** is built from the rows on screen, so it names its quarter and is hidden in งานเก่า, in a search and under a movement filter.
- **งานเก่า table** swaps the "นัดติดตามถัดไป" column for "จบเมื่อ".
- The mock seed has five made up งาน that finished in earlier quarters (`PR-OLD-…`), so mock mode can show งานเก่า.

### Decided while building slice 3

- **`quarterStats` counts by finished date**, the same rule as everywhere else. "ส่งของครบ / ปิดงาน" is every งาน that ended delivered or closed in the quarter, "เสียงาน / ยกเลิก" every งาน lost or cancelled in it. Each tile shows the count, the ฿ value when there is one, and the count of the quarter before.
- An add on order adds its value to the tile but is not counted as a งาน. A value in another currency is left out of the ฿ figure.
- **The cash tile stays on this month and the visits tile on this week.** Both already name their own period, and expected payments are planned by month.
- The stepper stops at the current quarter. The quarter is not kept in the URL here, because the section sits inside the CEO home page.
- ภาพรวมทีมขาย is shown on the CEO home only today. The sales manager's home does not render it. That was so before this change and is not changed here.

### RQ2 decisions

Recorded as each slice is built, in "RQ2 notes" below.

## Build plan

- [x] 1. `FinishedRule` SQL, `finishedOn` on `BoardDeal` and `TicketSummaryDto`, `utils/quarter.js`, `QuarterStepper` → AC-1, AC-2
- [x] 2. Ticket list `period`, `periodScope`, `olderCount`, no 500 cut; board `quarter` and `olderFinished`; งานทั้งหมด board, table and phone list on the quarter; งานเก่า; search groups → AC-3 to AC-7
- [x] 3. Team overview `quarter` and `quarterStats`; ภาพรวมทีมขาย by quarter → AC-8
- [x] 4. ใบเสนอราคา → AC-9
- [x] 5. ส่งของออก → AC-10
- [x] 6. แจ้งเตือน → AC-11
- [x] 7. HR request lists → AC-12

Each slice: mock API twin, API digests, lint, targeted tests, a check in the running app on desktop and phone width, a code review at medium effort, then one commit.

## Consequences

- No migration for RQ1. The finished date is derived, never stored.
- The project view of the ticket list is no longer bounded by 500 rows. It reads every order in the caller's scope, folds them into projects, then cuts by period. This is the cost of true counts. If the list grows slow, the next step is a stored finished date per project.
- A deep link to the table with a filter still works and still opens the table.

## RQ2 notes

(filled in as slices 4 to 7 are built)

### Slice 4, ใบเสนอราคา (AC-9)

Screen only. No API or database change.

- **One row per document.** In the default view (by number) the revisions of one number fold under the latest one. "เวอร์ชันก่อนหน้า n" opens them. They are closed by default, in both views. Before this they were open by default in the grouped view and separate rows in the flat one.
- **The row is the latest version, not the one in force.** A new draft revision of an approved quotation is the thing that needs you, so it is the row, and the approved one is one tap away. The grouped view keeps its old rule (the version in force on top).
- **Opens on this quarter.** "ไตรมาสนี้" is a new first choice in the ช่วงเวลา filter and the default. A quotation still being worked on (draft, or waiting for approval) shows whatever its date. A finished one shows when it was approved in this quarter, or dated in it when it was never approved. The cut is by document, so an older version always stays with its row.
- **What the quarter leaves out is one line**, "จบก่อนไตรมาสนี้ n ใบ · ดูทุกช่วงเวลา", under the list.
- **Cancelled quotations are one line** under ทั้งหมด, "ยกเลิกแล้ว n ใบ", which opens the ยกเลิก list. The ยกเลิก chip shows only while that list is open.
- **A search reads every period** and finds cancelled ones too.
- **Tab numbers on the quarter default.** รออนุมัติ and ฉบับแก้ keep the server's number, which is right because work to do is never cut by date. The open tab counts its own documents. อนุมัติแล้ว shows no number until it is opened, because the server count covers every period and would not match the list.
- **Not built: the two headed groups ยังไม่เสร็จ and อนุมัติแล้ว.** Sales asked on 2026-11-16 for this list to run by number, and a grouped order would undo that. The chips รออนุมัติ, ฉบับแก้ and อนุมัติแล้ว already split the list the same way. Please confirm, or say that the groups should win over the number order.

### Slice 5, ส่งของออก (AC-10)

Screen only. The list endpoint already takes a view and a date range, so nothing changed on the server.

- **Opens on the queue.** With no view in the address the desk shows "รอออกใบกำกับภาษี / อยู่ในคิวรอส่ง". It used to open on ทั้งหมด. The three count cards and the chips stay, with the queue first. A link that carries a search and no view still reads every row, so the bell links keep working.
- **The queue is grouped** เลยคิวส่ง, สัปดาห์นี้, ถัดไป, รอใบกำกับ, by the row's day against today (the week runs Monday to Sunday). A row with no tax invoice number is in รอใบกำกับ whatever its day. A row with no day is in ถัดไป. The groups show when the list is in its own order (by day) and there is no search. Sorting by another column or searching gives the plain list.
- **The groups are made from the page on screen** (50 rows). With more than 50 rows in the queue a group can continue on the next page. The count beside a group name is the rows on this page.
- **Delivered rows are one line** under the queue, "ส่งสินค้าแล้ว n รายการ · เปิดดูตามไตรมาส". It opens ส่งสินค้าแล้ว on this quarter, with the quarter stepper above the rows. The stepper writes the same วันที่ส่ง dates the date boxes hold, so the Excel export follows it. Leaving ส่งสินค้าแล้ว drops the quarter's dates.
- **A search inside ส่งสินค้าแล้ว reads every period.**
- Rows inside a group keep the order the server sent (latest day first). Say so if the nearest day should come first.

### Slice 6, แจ้งเตือน (AC-11)

Screen only. No API or database change. The rule lives in `frontend/src/components/common/notificationKind.js`.

- **What counts as ต้องทำ.** The API has no "needs action" flag, so the split is read from the notice type. ต้องทำ is a type that ends in `_REQUESTED`, `_SUBMITTED`, `_REJECTED`, `_RETURNED`, `_DUE`, `_DUE_TODAY`, `_OVERDUE` or `_FAILED` (plus the bare `SUBMITTED` and `REJECTED`), and five named ones: `PRICE_PROPOSED`, `FACTORY_RESPONSE_READY_FOR_COSTING`, `FACTORY_EMAIL_READY`, `LINE_NOT_DELIVERED`, `PUBLISH_RELEASE_NOTE`. Every other type is แจ้งให้ทราบ. **Please confirm this list.** The lasting fix is a flag set by the server where each notice is created. That touches every place that sends a notice and needs a migration, so it was not done here.
- **A ต้องทำ notice leaves ต้องทำ when it is opened.** The API cannot tell whether the work behind it was done. It then sits under แจ้งให้ทราบ.
- **The bell number counts only unread ต้องทำ**, on the bell, on the phone tab and on the account phone home. Unread news with nothing to do shows as a small dot on the bell, with no number, so it is not lost.
- **แจ้งให้ทราบ is grouped per งาน.** The newest notice of a งาน is the row. "อีก n เรื่อง" opens the rest. A notice with no งาน stands alone.
- **Filing after 14 days. Please confirm.** A แจ้งให้ทราบ notice that has been opened and is older than 14 days moves under one line, "เก่ากว่า 14 วัน n เรื่อง", which opens them. Nothing is deleted and nothing is marked read. An unread notice is never filed, however old. The 14 is `NOTICE_FILE_AFTER_DAYS`.
- The self service page (employee, HR) uses the same three parts and keeps its "อ่านทั้งหมด" button.

### Slice 7, HR request lists (AC-12)

Screen only. No API or database change. The shared piece is `frontend/src/components/common/DecisionGroups.jsx`, used by คำขอแก้ไขข้อมูล, OT, แก้ไขเวลา and เงินสวัสดิการ.

- **รอตัดสิน on top, ตัดสินแล้ว below.** Each decided month is one line ("ธันวาคม 2569 · 15 รายการ") that opens. Months are closed when the page opens, newest first.
- **What counts as รอตัดสิน.** คำขอแก้ไขข้อมูล: `pending`. แก้ไขเวลา: `SUBMITTED`. OT and เงินสวัสดิการ: `SUBMITTED` or `MANAGER_APPROVED`. Everything else, cancelled included, is ตัดสินแล้ว.
- **Which month.** The Bangkok month of the newest decision date the row carries (CEO approval, review, manager approval), else the day it was asked, else the work day. A cancelled request files under the month it was cancelled when the row carries that date, else the month it was asked.
- **A chosen status turns the grouping off** and shows the plain list, so the status filter still works as before. The date range and period filters of OT and เงินสวัสดิการ still decide which rows are loaded, so the months you see stay inside that range.
- The phone list of คำขอแก้ไขข้อมูล already split รออนุมัติ from the rest, so it was left as it is.

### Decided in the review of slices 3 to 7

- **ภาพรวมทีมขาย quarter figures follow the project rule.** An order is left out of ส่งของครบ / ปิดงาน and เสียงาน / ยกเลิก while another ACTIVE order of the same project (the root or an add-on) is still work to do. This matches the board, where such a project is still open. Once the last order finishes, each order counts in the quarter of its own finished date.
- **ใบเสนอราคา folds a cancelled document whole.** On ทั้งหมด a document whose latest version is cancelled leaves the list with all its versions, and "ยกเลิกแล้ว n ใบ" counts documents.
- **Mock data added for the new states.** A quotation with an older version, a cancelled quotation dated today, and for the CEO login a ต้องทำ notice, a งาน with three notices and one notice old enough to file.
