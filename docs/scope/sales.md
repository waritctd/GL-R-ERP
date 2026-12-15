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

### 40. Money and delivery work lists (requests #136 and #140) · needs a decision
Two requests from the same team, drawn as one design family, so they are one redesign in two parts. Neither part adds a new screen. Each one turns a screen that exists into a single list with three count cards, chips, search, a date filter and an Excel export.
1. Money (request #136). The รับเงินแล้ว tab in เอกสารขาย › การเงิน becomes การรับเงิน: one row for each amount received and for each AI or IV that still waits for money. It shows the source document, the IR number, one combined status, the due date and one next action. The four Sales Support people and accounting see the same list, as they do today.
2. Delivery (request #140). การขนส่ง › ส่งของออก, the single list from spec 0023, gains the count cards, chips, search, date filter, export, a note column and a status you change in the row. It keeps the nine delivery statuses and the rule on who may change them.

Most of what the two mockups ask for is already there under another name. The new parts are the combined money rows with their counts, a due date for a deposit AI, the IR number on a money row, the two exports, and delivered work staying in the delivery list.
**Done when:** Sales Support and accounting can answer three questions from การรับเงิน without opening a job (what came in today, which money has no AI or IV number yet, which AI or IV is unpaid or overdue), the warehouse and its readers can see every delivery request with its status in ส่งของออก and filter it by the three cards, and both lists export the rows on screen.
- [ ] Design it (spec): `/architect money and delivery work lists`

Design boards SD01 to SD04 are on the Portal Prototype canvas (pages เอกสารขาย and การขนส่ง · ขาออก), waiting for the owner to review. Questions for the owner that belong in the spec:
- Should a delivery request that is on a truck trip or already delivered stay in ส่งของออก? Spec 0023 takes it off the list today.
- A deposit AI has no due date. Is it overdue after a set number of days, or never?
- May Sales Support record money received from the list? The ruling of 2026-12-08 says yes, the backend still lets only accounting do it.
- Does the ทำใน Express แล้ว tick stay, or does the AI or IV number replace it?
- Does เอกสารขาย get its own delivery tab, or a shortcut to ส่งของออก?

### 41. Goods issue, loan and return documents (request #140) · needs a decision
The delivery mockup filters by four document types. Only the tax invoice exists today. ใบจ่ายสินค้า, ใบยืมสินค้า and ใบคืนสินค้า are new: no table, no number and no screen. This is the largest part of the request, so it is its own feature and waits for an owner ruling on whether to build it at all.
**Done when:** the owner has ruled on each of the three documents, and for each one kept, the warehouse can record it against a delivery, see it as a row in ส่งของออก, filter by its type and open its file.
- [ ] Design it (spec): `/architect goods issue, loan and return documents`

Board SD05 shows how it could look. Questions for the owner: are these issued in Express and only logged here, like the tax invoice, or numbered and printed by the portal? Must a loan or a return belong to a job? Do they move stock? How does a return relate to the credit note?
