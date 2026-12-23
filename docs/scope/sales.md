# Scope: Sales

From first contact with a customer to a confirmed order. The current flow is described in [`docs/sales-workflow.md`](../sales-workflow.md). Index: [index.md](index.md).

### 20. Customers and deal parties · existing
Customer records with Thai addresses, contacts, and the other parties on a deal such as designers. code in `hr/customer`, `hr/dealparty`, `hr/designer`, `hr/location`, `features/locations`

### 21. Deals and the stage pipeline · existing
A deal (shown as งาน) moves through fifteen stages with gates between them. It has an owner and a keyer, activities, attachments, and pause and cancel reasons. The stage rules live in the backend. code in `hr/ticket`, `features/tickets`

### 22. Price requests and pricing decisions · existing
Sales ask for a price, import adds the factory quote and costing, and the CEO decides in a pricing workspace, including the container rule and special prices. code in `hr/pricingrequest`, `hr/pricing`, `hr/pricingcosting`, `hr/pricingdecision`, `hr/factoryquote`, `features/pricingRequests`, `features/ceoSettings`

### 23. Quotations · existing
The quotation editor with revisions, approval, a chosen preparer, Thai or English output, and the customer document made from the company form. The money model is in [`docs/decisions/quotation-deposit-invoice-model.md`](../decisions/quotation-deposit-invoice-model.md). code in `hr/dealquotation`, `hr/customerquotation`, `features/quotations`

### 24. Order confirmation and deposit notice · existing
Confirming an order from an approved quotation, undoing that confirmation, and the deposit notice that copies the quotation lines. code in `hr/orderconfirmation`, `hr/deposit`, `features/deposits`, `features/documentChain`

### 25. Sales board, my work and visits · existing
The rep's own board of work, the team board for managers, and customer visits. code in `hr/salesboard`, `features/salesBoard`

### 26. Dashboards and sales analytics · existing
Landing pages for each role, the CEO analytics page, and the weekly analytics job. Metric definitions are in `analytics/metrics.yml`. code in `hr/dashboard`, `hr/salesanalytics`, `hr/analytics`, `features/dashboard`

## Slice 1: Add on orders

### 33. Add on orders · needs a decision
A customer orders more under the same project. The second order never replaces the first. Each order keeps its own quotation, payment and import line, and the lists still show one row per project with a count of orders.
**Done when:** a rep can start a second order inside a deal, the same item reuses its approved price with no second approval, orders are numbered 1, 2 and so on under the project number, commission is worked out per order, and the deal table and board show one row per project.
- [ ] Design it (spec): `/architect add on orders`

Three business questions are still open and belong in the spec: a quantity cap on instant approval, changing the deposit percent without approval, and who may open an add on order.

## Slice 2: Document generators

### 34. Document generators follow the quotation editor · needs a decision
Every screen that creates a customer document should look and work like the quotation editor, so staff learn one pattern.
**Done when:** the deposit notice and invoice screens use the same header, field grid, item table, totals block and save bar as the quotation editor, and what the screen shows matches the real PDF.
- [ ] Design it (spec): `/architect document generators follow the quotation editor`

Three calls are still open and belong in the spec: keep or drop the side preview, invoice as a page or a dialog, and whether lines can be edited or stay locked.

## Slice 3: Weekly report replacement

### 35. Weekly report replacement · in-progress
The portal writes the weekly sales report that reps now write by hand, so keeping deals current in the portal is all a rep has to do. Deal lists by date range and the receipts import already exist (features 21 and 32). Spec: [0003](../specs/0003-weekly-report-and-today.md)
**Done when:** each rep's weekly report is produced from portal data with an expected payment date per deal, late dates are shown as slips and not as errors, the received amount matches the accounting receipts (every order counts, Ploy 2026-11-26), and managers and the CEO have a team view of every rep's report and of slipped payments. No quiet-job measure (Ploy, 2026-11-26).
- [x] Design it (spec): `/architect weekly report replacement`
- [x] Build it: `/develop weekly report replacement` (code: `hr/salesboard/WeeklyReport*`, `features/dashboard/WeeklyReport.jsx`, `SalesOverview.jsx`, `ManagerOverview.jsx`)
  - [x] Rep weekly report (endpoint, money cutoff, dashboard switch)
  - [x] Team weekly report
  - [x] Rep งานวันนี้ redesign
  - [x] Manager งานวันนี้ redesign
- [x] Verify it: real-app walk on a demo database, rep and manager, desktop and phone (2026-11-26)
- [ ] Test it: `/test weekly report replacement`

## Slice 4: Import corrects factory lines

### 36. Import adds or moves a line on a contacted factory · in-progress
Import can add a missed line to a factory it already contacted, or move a line to another factory, without waiting for Sales to start a new round. Prices already entered stay, and the quote is confirmed again before it reaches the CEO. Spec: [0002](../specs/0002-import-add-move-quote-items.md)
**Done when:** a line with no factory can join a contacted factory, a line can move with a reason, costs use the right thickness and origin, and the CEO gate stays closed until every changed quote is confirmed.
- [x] Design it (spec): `/architect import adds or moves a line on a contacted factory`
- [ ] Build it: `/develop import adds or moves a line on a contacted factory`
  - [x] Add a missed line to a contacted factory (AC-1, AC-2, AC-3, AC-10, AC-11)
  - [ ] History, notices and the follow up email (AC-4, AC-9)
  - [ ] Move a line, including catalog lines (AC-5, AC-6, AC-7, AC-8, AC-9)
  - [ ] Mock API, API digests and revised tests (AC-1, AC-5, AC-10)
- [ ] Verify it: `/check verify import adds or moves a line on a contacted factory`
- [ ] Test it: `/test import adds or moves a line on a contacted factory`

## Slice 5: No order of work guards

### 39. Remove the order of work guards from the sales flow · in-progress
Owner ruling, 2026-12-14: no step waits for another step. Each role can always do its own step, the stage and statuses only record what people say happened, and a fully paid deal counts for sales commission. Rules that protect the data stay (quantities, duplicates, issued documents, permissions, locked deals), and so do the document rules for the tax invoice request, the remaining invoice and the slip to account. Spec: [0024](../specs/0024-remove-flow-guards.md)
**Done when:** import, warehouse, account, sales and the CEO can each finish their step on any active deal with no refusal that names another step, a commission can be recorded for any fully paid deal, every kept guard still refuses, and `docs/sales-workflow.md` describes the new rules.
- [x] Design it (spec): `/architect remove the order of work guards from the sales flow`
- [ ] Build it: `/develop remove the order of work guards from the sales flow`
  - [x] Deposit guards and delivery caps (AC-1, AC-2, AC-3, AC-4, AC-6, AC-13, AC-15)
  - [x] Confirmed order guards and the automatic order confirm (AC-5, AC-13, AC-14)
  - [ ] Import marks, final payment and hand stage moves (AC-6, AC-7, AC-8, AC-9, AC-15)
  - [ ] Close with a warning (AC-10)
  - [ ] Commission on fully paid, then the workflow doc (AC-11, AC-12, AC-16)
- [ ] Verify it: `/check verify remove the order of work guards from the sales flow`
- [ ] Test it: `/test remove the order of work guards from the sales flow`

## Slice 6: Money and delivery work lists

### 40. Money and delivery work lists (requests #136 and #140) · done
Two requests from the same team, drawn as one design family, so they are one redesign in two parts. Neither part adds a new screen. Each one turns a screen that exists into a single list with three count cards, chips, search, a date filter and an Excel export.
1. Money (request #136). The รับเงินแล้ว tab in เอกสารขาย › การเงิน becomes การรับเงิน: one row for each amount received and for each AI or IV that still waits for money. It shows the source document, the IR number, one combined status, the due date and one next action. The four Sales Support people and accounting see the same list, as they do today.
2. Delivery (request #140). การขนส่ง › ส่งของออก, the single list from spec 0023, holds every delivery request but still opens on the work to do. Chips with counts open the rest: ต้องทำ (the default), อยู่ในรอบรถ, ส่งแล้ว and ทั้งหมด. The three count cards are those counts. It also gains search, a date filter, the export, a note column and a status you change in the row. It keeps the nine delivery statuses and the rule on who may change them.

Most of what the two mockups ask for is already there under another name. The new parts are the combined money rows with their counts, the IR number on a money row, Sales Support recording money, the two exports, and the on trip and delivered views of the delivery list.

Owner rulings, 2026-12-15:
- One delivery list, default view ต้องทำ as today. ส่งแล้ว starts on a recent date range so the list stays short.
- A deposit AI is never overdue. An unpaid AI sits under รอตามเงิน with no due date and no red. Red shows only where a real due date exists, as today.
- Sales Support may record money received from the list, the same as accounting, and only with the slip the rep attached as proof. The backend permission must change for this.
- Typing the AI or IV number is what marks a row done in Express. The ทำใน Express แล้ว tick stays only in the row menu for rows with no number to type (receipts). No tick already saved is lost.
- One screen, not two. เอกสารขาย shows a งานจัดส่ง tab that opens ส่งของออก, and Sales Support sees the same tab row there.

**Done when:** Sales Support and accounting can answer three questions from การรับเงิน without opening a job (what came in today, which money has no AI or IV number yet, which AI or IV is unpaid or overdue) and can record money against a slip from the same list, the warehouse opens ส่งของออก on its work to do and can reach on trip and delivered requests with one tap, Sales Support reaches that list from เอกสารขาย, and both lists export the rows on screen.
- [ ] Design it (spec): `/architect money and delivery work lists` (skipped: built from the boards and the rulings above, no spec was written)

Design boards SD01 to SD04 are on the Portal Prototype canvas (pages เอกสารขาย and การขนส่ง · ขาออก), updated with the rulings above.

Shipped without a spec, v2.55.0 to v2.56.0 (2026-12-15 and 16), each part walked on the test site before production:
- การรับเงิน: the combined rows, counts, chips, search, type filter, IR number, due dates and the Excel export. Sales Support records money against a slip. The AI or IV number marks a row done.
- ส่งของออก: the four chips with counts, search, the date range on ส่งแล้ว, the job code on every row. เอกสารขาย has the งานจัดส่ง tab, and accounting can read the list.

Checked in the code on 2026-12-16, for the three parts of ส่งของออก that were in doubt:
- The status change in the row is built (the เปลี่ยนสถานะ menu on each row).
- The export is built on the รายงานขนส่ง tab of the same page, not on the ส่งของออก list. It downloads the filtered rows as Excel.
- The note can be searched on ส่งของออก but does not show on the row. It shows on รายงานขนส่ง and in the status sheet.

Owner ruling, 2026-12-16: the export and the note on รายงานขนส่ง are enough, they are not added to the ส่งของออก list. This feature is done.

Replaced the same day by request #141 (spec 0026): ส่งของออก opens on ทั้งหมด (not ต้องทำ), and the note and an Excel export are on the list. Only the warehouse manager records deliveries and sets statuses (she may add her own); sales sends the request and follows the status.
Code in `hr/salesdocuments`, `hr/deliveryrequest`, `features/quotations` (`MoneyList.jsx`), `features/fulfilment`, `features/warehouse`

### 42. การรับเงิน opens the source document (request #136) · done
Asked by the owner on 2026-12-15, after the list shipped. The number in the เอกสารต้นทาง column opens that document in a new tab: the quotation PDF, the tax invoice file or the AI file. A number with no file stays plain text. No access rule changed.
**Done when:** anyone who sees a row on การรับเงิน can open its source document with one tap, and a row with no file shows no dead link.
Live in v2.56.0. No spec, built from boards SD21 and SD22. Code in `hr/salesdocuments`, `features/quotations` (`MoneyList.jsx`)

### 41. Goods issue, loan and return documents (request #140) · done
Parked by the owner on 2026-12-15, to come after feature 40. The delivery mockup filters by four document types and only the tax invoice exists today. ใบจ่ายสินค้า, ใบยืมสินค้า and ใบคืนสินค้า are new: no table, no number and no screen. The owner reads the request as a document generator that lives in the delivery screen. Feature 40 leaves room for these types in its document type filter and designs nothing more for them.
**Done when:** the warehouse can make each of the three documents from the delivery screen, see it as a row in ส่งของออก, filter by its type and open its file.
- [x] Design it (spec): `/architect goods issue, loan and return documents`

Only ใบจ่ายสินค้า was built here, by the owner's ruling of 2026-12-16. It is live since v2.60.0. Spec [0027](../specs/0027-goods-issue.md) · code in `hr/goodsissue`, `features/warehouse`. ใบยืมสินค้า and ใบรับคืนสินค้า moved to features 57 and 58 in [stock.md](stock.md), where they also move stock.

Board SD05 keeps the first sketch for reference. Questions to answer when this is picked up: must a loan or a return belong to a job, do these documents move stock, and how does a return relate to the credit note?

## Slice 7: Deposit taken outside the portal

### 43. The remaining invoice deducts a deposit taken outside the portal · done
Owner ruling, 2026-12-16. Jobs that began before the portal took their deposit outside it, so the portal holds no deposit notice for them and the remaining invoice billed the full amount. The deposit is recorded the normal way (the rep attaches the slip, accounting or Sales Support records it) and the remaining invoice deducts all money received before it, money paid on a tax invoice included. With nothing recorded the form warns and still lets the user go on. Confirming the order keeps the job's outside deposit mark.
**Done when:** a remaining invoice on such a job bills only what the customer still owes, the user is warned when no deposit is recorded and is never stuck, and normal jobs and ไม่รับมัดจำ jobs behave as before.
Live in v2.56.0 and v2.56.1. No spec, built from boards OD1 and OD2. Code in `hr/ticket` (`TicketRepository.outsideDepositSql`), `hr/deposit`, `features/tickets` (`RemainingInvoiceDialog.jsx`)
