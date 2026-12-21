# 0030. Tax invoice page: count cards, search, rep filter and cancelled list (request #149)

**Date**: 2026-12-21
**Status**: Accepted (owner, 2026-12-21: prototype TX03 and every recommendation below taken, with one correction, the warehouse sees the page and its amounts too). Built 2026-12-21, not released yet
**Requests**: #149 (feature request, from Sales Support). The portal already marks #149 RELEASED (18 Dec), because v2.61.0 shipped a rep column and a rep picker on the เอกสารขาย tab. This spec is the remaining part: the `/tax-invoices` page.

## Summary

The sales team asked for the `/tax-invoices` page to work like their own sheet: three count cards (รอออกใบกำกับ, ออกแล้ว, ยกเลิก) that act as tabs, one search box, one table with eight columns, and a filter on the sales rep. Most of this is a new view over data we already keep. Two parts are real new work: a **cancelled list** (today a cancelled invoice is erased and leaves no readable record) and a **sales rep** on each row that the list can filter by. We recommend one thin change, built in slices from the data up, with the cancelled snapshot first because everything on the ยกเลิก card depends on it.

## Context

Today the page has a queue (`GET /delivery-requests/awaiting-invoice`) and an issued list (`GET /delivery-requests/issued`, newest 100). Voiding (`POST /delivery-requests/{rid}/void-invoice`) calls `clearInvoice`, which sets the round back to FORWARDED and blanks the invoice number, date, total, recorded amount, receipt, attachment, payment state and the frozen customer name, tax ID, branch and address. It writes two events with the reason as free text. After that the round is simply back in the queue, so "cancelled" is not a state anyone can list.

Who can open the page: the account role (queue only, read only, limited to their scope) and holders of the issue grant. Import never. The requester is Sales Support and holds the `ISSUE_TAX_INVOICE` and `READ_ALL_SALES` grants (read from production on 2026-12-21), so they can already open `/tax-invoices` and see every row. An ordinary sales rep cannot, in the route guard (`canViewTaxInvoices`) or in the Java service (`DeliveryRequestService.invoiceQueue`, `issuedInvoices`). That is not part of this request, see Follow-up. The warehouse cannot open it either, and the owner has ruled that it should (see Rulings).

The prototype is on the shared design canvas as board TX03 with desktop and phone side by side for every state. Its page, three cards, eight columns and rep filter follow the requester's layout picture. Purple letters A to J on it are the gaps this spec closes.

## Requirements

**User stories**:
- As Sales Support, I want to see every งาน that is waiting for a tax invoice, issued, or cancelled, and filter by sales rep, so that I can answer a rep or a customer without asking the account team.
- As a warehouse person, I want to read the same page, amounts included, so that I know which งาน are waiting for an invoice before the goods leave.
- As the person who issues invoices, I want to search by customer, QT, DL, IR number or rep, and see why an invoice was cancelled, so that I can find a งาน fast and fix it.

**Acceptance criteria**:
- **AC-1**: Three count cards act as tabs: รอออกใบกำกับ (blue), ออกแล้ว (green), ยกเลิก (orange), each with the title first and then "n รายการ". The selected card is clearly marked. The counts follow the search and the rep filter. (A, G, F)
- **AC-2**: The ยกเลิก list shows every voided invoice with its number (column 6) and the reason (column 7) side by side, the cancel date, and the customer, tax ID and branch it was issued to, even after the งาน was issued again. ออกแล้ว shows column 6 only. รอออกใบกำกับ shows neither. (A, B, E)
- **AC-3**: A void keeps the data needed for AC-2 in a new snapshot table, in the same transaction as the void. Voids made before this change are backfilled from the event text where it can be read, and left with an empty reason where it cannot. (A, B, E)
- **AC-4**: Column 3 shows one line of codes in link style, "QT-… | DL-…-1 (IR-…)", then the item bullets with quantity and "+n รายการ", then หมายเหตุ. (C, D)
- **AC-5**: One search box (placeholder "ค้นหาลูกค้า / เลขที่ QT / DL / IR / ฝ่ายขาย") finds a row by customer name, QT, DL, IR number, invoice number or sales rep. Search runs on the server so it is not limited to the newest 100. (G)
- **AC-6**: A sales rep filter on column 8. Each row carries the rep's id and name. A reviewer can filter by one rep. (F)
- **AC-7**: Column 4 on a queue row shows สลิปรอยืนยัน or รับเงินแล้ว, each with a link "(กดดูสลิปได้)" that opens the slip, or ยังไม่ชำระ. An issued row keeps its stored state (รับเงินแล้ว, รอรับเงินหลังส่งมอบ, วางบิล). A cancelled row shows the state it had just before the void, with no link. Column 5 shows the amount and, when a deposit is deducted, the line "หักมัดจำ <AI number>: <amount>" under it. (H, I)
- **AC-8**: A งาน that was cancelled and is back in the queue shows a flag "ยกเลิกแล้ว รอออกใหม่". (J)
- **AC-9**: Issue grant holders, the account role and every warehouse person can open the page and read all three cards, amounts and deposit line included. Account stays inside its scope. The warehouse and account gain no new action. An ordinary sales rep and the import role still cannot open it.
- **AC-10**: The phone layout keeps the same cards and search, one row per card, with a sheet for the filter. Sales screens say งาน, never ดีล.

## Decision

**Chosen option**: build one thin end to end slice at a time, starting with the cancelled snapshot. The page keeps its two existing endpoints and gains one new list endpoint for cancelled invoices. The row shape gains the new fields in place, so older clients keep working.

Rep means the person who owns the งาน (`created_by` on the ticket), with the person who keyed it as a second match, the same rule the shipping report uses (`t.created_by = :owner OR t.keyed_by = :owner`). Opening the page to ordinary sales reps is out of scope for this request.

**Implementation skills**: none installed for Spring or Flyway (declined in `AGENTS.md`). Follow `backend/AGENTS.md` and `frontend/AGENTS.md`, and the shared components in `frontend/src/components/common`.

## Feature design

**Data model sketch**

New table `sales.invoice_void` (one row per void, never updated, never deleted):

| Column | Type | Source |
|---|---|---|
| void_id | bigint identity, key | generated |
| delivery_request_id | bigint, nullable, foreign key to `sales.delivery_request`, set null on delete | the round being voided. Empty once the round itself is gone (undoing an order deletes its open rounds) |
| round_no | integer, nullable | the round's number, kept because the round can go |
| ticket_id | bigint, not null | the round's ticket |
| invoice_number | text, null only on a backfilled row whose event could not be read | the round's `invoice_number` before `clearInvoice` |
| invoice_date | date | the round's `invoice_date` |
| invoice_total | numeric(14,2) | the round's `invoice_total` |
| customer_name, customer_tax_id, customer_branch | text, nullable | the frozen `invoice_customer_*` columns (V264) |
| payment_state | text, nullable | what column 4 showed just before the void: SLIP_PENDING when the invoice had a waiting slip, else the round's `payment_state` (AFTER_DELIVERY, BILLING), else null for ยังไม่ชำระ. Read before `withdrawForVoidedInvoice` runs. Null on backfilled rows |
| reason | text, not null (empty string for backfilled rows with no reason) | the reason the user typed, already required to be 5 characters or more |
| voided_by | bigint, foreign key to employee | the actor |
| voided_at | timestamptz, not null | server time, shown in `Asia/Bangkok` |

Index on `(voided_at desc)`, `(ticket_id)` and `(delivery_request_id)`. The migration is V294, forward only.

**API surface**

| Endpoint | Method | Key inputs | Key outputs | Auth | Key errors |
|---|---|---|---|---|---|
| `/delivery-requests/awaiting-invoice` | GET | `q`, `repId` (new, optional) | existing fields plus qt/ir codes, item lines, note, rep, tax ID and branch, payment state, slip id, expected amount, deposit line, cancelled flag | grant holder, account (in scope), warehouse | 403 |
| `/delivery-requests/issued` | GET | `q`, `repId`, `page` | existing fields plus codes, lines, note, tax ID, branch, rep, slip id, deposit line | grant holder, account (in scope), warehouse | 403 |
| `/delivery-requests/cancelled` (new) | GET | `q`, `repId`, `page` | one row per void: invoice number, date, total, reason, customer, tax ID, branch, codes, rep, voided_at | same as issued | 403 |
| `/delivery-requests/counts` (new) | GET | `q`, `repId` | three counts, and the reps to filter by | same as the lists | 403 |
| `/delivery-requests/{rid}/void-invoice` | POST | reason | unchanged, and now also writes the snapshot row | unchanged (`requireInvoiceCorrector`: grant holder, or account in scope) | 400 short reason, 409 |

Every new method goes in `hrApi.js` and `mockApi.js` (name the Java class the mock mirrors), then the digests in `docs/api/` are regenerated.

**Value sourcing**

| Action | Value produced or displayed | Source |
|---|---|---|
| Show a row (all cards) | DL code | `displayCode`, already returned (ticket `code`, shape DL-year-seq) |
| Show a row | QT number | the round's `quotationNumber` (RoundDto) |
| Show a row | IR number(s) | `sales.import_request.doc_number` with status ISSUED, read per deal in `SalesDocumentsRepository`. A deal can have several: show the first and "+n" |
| Show a row | item lines and note | the round's own lines (the same lines the invoice prints) and the round note |
| Show a row | rep id and name | ticket `created_by`, joined to `hr.employee` (the join already exists in the report query) |
| Issued rows | tax ID and branch | frozen `invoice_customer_tax_id`, `invoice_customer_branch` (V264) |
| Cancelled rows | everything about the old invoice | the `invoice_void` row |
| Queue rows | tax ID and branch (so they show before issue) | the round's buyer (`DeliveryRequestService.roundBuyer`), the same name, tax ID and branch the round page prints on the invoice |
| Queue rows | payment state (column 4) | Not stored on the round before the invoice is confirmed (`payment_state` is set by `markInvoiced` and cleared by `clearInvoice`), so it is derived per deal. สลิปรอยืนยัน when the deal has a `sales.payment_slip` with status PENDING. รับเงินแล้ว when the deal's recorded money covers what is due (`SummaryFacts` payable and paid in `TicketRepository`, the same facts the finance worklist uses). Otherwise ยังไม่ชำระ. Not in the queue response today, new in the DTO |
| Rows with a slip | slip link | `sales.payment_slip.slip_id` of the newest PENDING or CONFIRMED slip of the deal, opened with `GET /payment-slips/{id}/file?inline=true`. An issue grant holder can read every slip (`PaymentSlipService.requireReadable`), so the requester can open it. Not on cancelled rows: the void withdraws the waiting slip, and is refused outright once account has confirmed it. Not sent to the warehouse, which cannot open slip files (`PaymentSlipService.READERS`) |
| Issued rows | payment state (column 4) | the round's stored `payment_state` (PAID, AFTER_DELIVERY, BILLING), as the issued list shows today |
| Queue rows | amount (column 5) | `ExpectedDto.amount` of the round, computed by the round page today (goods value less the deposit share). Not in the queue response, new. The round page still hides it from the warehouse, only this page shows it |
| Rows with a deposit | deposit line (column 5) | amount: `ExpectedDto.depositShare`. An issued row shows it only when its typed total is the expected amount (within 1 baht), because a different total says nothing about the deposit. Document number: `sales.deposit_notice.ai_number` (V272) of the deal's ISSUED notice. The AI number exists only after account has entered it, so when it is empty the line shows the amount alone. Not in the list responses today, new |
| Cancelled flag | re-issue marker | `invoiceVoids(ticketId) > 0` and the round is currently in the queue |
| Counts | three numbers | the same filtered queries as the lists, counted. They follow `q` and `repId` |
| Rep filter options | list of reps | distinct reps present in the three lists the caller may see |
| Backfill | reason, number, amount of old voids | the `TAX_INVOICE_VOIDED` ticket event text, which holds all three. Where the text cannot be parsed, leave the field empty and keep the row |

**Key invariants**
- The snapshot row and the void happen in one transaction. If the snapshot cannot be written, the void fails.
- A snapshot row is never edited or deleted. Money rules are unchanged: `BigDecimal`, `HALF_UP`, `Asia/Bangkok`.
- Counts always equal the number of rows the same filters would list (not capped at 100 for the count, and the lists page instead of cutting at 100).
- Search never widens access. It runs inside the caller's scope.

**Security model**
- Issuer (grant holder): sees every row on all three cards, with rep filter.
- Account role: all three cards, read only on this page, inside its scope. It can void today and that does not change.
- Warehouse (every warehouse person, `WarehouseStaff.is`): all three cards, all rows, read only, with the amount, the deposit line and the payment state. No slip file. The warehouse manager can already issue (`TaxInvoiceIssuer.may`) from the round page, and that does not change.
- This is a new exception to "the warehouse reads the invoice total and no other money" (spec 0023). It covers these three lists only. `RoundDto`, `AttachmentController` and the warehouse notices stay price free. Give the lists their own reader check, do not loosen `requireGrantHolder`, which also guards payment proof upload. Update the comments on `TaxInvoiceIssuer` and `requireGrantHolder` that say the warehouse manager never reads a price.
- Front end: `/tax-invoices` needs the warehouse in `canViewTaxInvoices` and in the list of paths a locked role may open, plus a menu entry. Without the second one the page stays shut in production.
- Import role: never.
- Sales rep (ordinary): no access today and none added by this spec. Sales Support holds the issue grant and `READ_ALL_SALES`, so the requester already has the access this page needs.

**Critical test scenarios**
- Void then list: voiding an invoice adds one cancelled row with the reason, number, customer and tax ID, and the queue row carries the flag. Verifies **AC-2, AC-3, AC-8**.
- Void inside a failing transaction leaves no half state. Verifies **AC-3**.
- Search by each of customer, QT, DL, IR, invoice number and rep returns the same row, and a search for text that matches nothing returns zero and zero counts. Verifies **AC-1, AC-5**.
- Rep filter returns only that rep's rows on all three cards, and counts match. Verifies **AC-1, AC-6**.
- A warehouse person reads all three lists with amounts, gets no slip id, and still gets 403 on voiding and on payment proof upload. The round page still hides the expected amount from them. Verifies **AC-9**.
- An ordinary sales rep and the import role still get 403 from the three lists. Verifies **AC-9**.
- On a 360 wide phone the cards, search, filter and slip link are usable. Verifies **AC-10**.

## Build plan

Tracer Bullet, thin end to end slices, each shown running on the demo data before the next starts.

1. **Cancelled list (A, B, E, J)**. Migration for `invoice_void`, write the snapshot in the void transaction, backfill from events, `GET /delivery-requests/cancelled`, the ยกเลิก card and the re-issue flag on queue rows. Satisfies AC-2, AC-3, AC-8.
2. **Codes and lines on the rows (C, D)**. Add QT, IR, item lines and note to the queue, issued and cancelled DTOs, and the eight column table. Satisfies AC-4.
3. **Rep and search (F, G)**. Rep id and name on the DTOs, `q` and `repId` on the endpoints, counts endpoint, the cards as tabs. The finance worklist search (FS1) is on `develop` now: reuse its shared box, `components/common/SearchField.jsx`. Satisfies AC-1, AC-5, AC-6.
4. **Payment state, slip link, amount and deposit line (H, I)**. Satisfies AC-7.
5. **Phone layout (AC-10)** is built inside each slice above, not as a last step.
6. **Readers (AC-9)**: account on the issued and cancelled cards, and the warehouse on all three. Java check, route guard, menu entry and tests in one slice, after slice 4 so the warehouse never sees a half built page.
7. Digests in `docs/api/`, mock twins, and a short entry in the What's New page (written with the release, because those entries are filed per version).

## Rulings (owner, 2026-12-21)

1. A row's sales rep is the owner of the งาน (`created_by`). The person who keyed it (`keyed_by`) is a second way to find it.
2. The account role also sees ออกแล้ว and ยกเลิก, read only, in the same scope as today's queue.
3. Queue rows show the expected amount and the deposit line. **Correction by the owner: the warehouse sees them too.** Read as: every warehouse person can open this page, read only.
4. "IR" is the import request number. When a deal has several, show the first and "+n".
5. The slip link reads "(กดดูสลิปได้)".
6. A cancelled row shows the payment state as it was, with no slip link.
7. The due date groups go away. Rows sort by due date, with an overdue tag.
8. Row actions stay in an extra last column (ดำเนินการ) and the ⋯ menu.
9. The issued and cancelled lists page through all rows, newest first.
10. The cancelled card shows column 6 (invoice number) and column 7 (reason) side by side.

Kept on TX03 although they are not in the picture: the ดำเนินการ column, the overdue and due today tags, the "ยกเลิกแล้ว รอออกใหม่" flag (J), the cancelling person's name under the reason, and the ⋯ menu on issued rows.

## Consequences

- One new table and one migration. Forward only, so a mistake is fixed by a later migration.
- The void now writes one more row. If the backfill cannot read an old event, that cancelled row has an empty reason, which the screen shows as "ไม่มีเหตุผลเดิม".
- The list DTOs grow. The mock and the digests move with them.
- Search over four document types needs joins, so the list queries are measured with `npm run speed:time` after slice 3.
- Queue rows now carry money (expected amount, deposit). Everyone who can open the page sees it, the warehouse included. Other warehouse screens stay as they are.

## Follow-up

- Process: #149 is already RELEASED for the earlier rep column. Confirm in the portal how the remaining work is tracked before any build starts (`docs/problem-requests/AGENTS.md`).
- The prototype is board TX03 on the "GL&R Portal Prototype" design canvas, page ใบกำกับภาษี. The gap notes sit beside it.
- A separate standalone prototype copy exists and can be deleted by the owner.
- **Ordinary sales reps cannot open `/tax-invoices`** (route guard and Java service). Not needed for #149, because the requester holds the issue grant. If the owner wants reps to see their own invoices, the recommendation is read only access to their own งาน (`created_by` or `keyed_by`), enforced in the Java service and the route guard together, with a test that a rep cannot see another rep's row. This is the owner's decision and a separate request.

## Rationale

The cancelled list cannot be built without a snapshot, because the void erases the data on purpose. So the snapshot comes first and is written in the void transaction. The rest is read only widening of rows we already return. One search component across the finance worklist and this page avoids two behaviours for the same box.
