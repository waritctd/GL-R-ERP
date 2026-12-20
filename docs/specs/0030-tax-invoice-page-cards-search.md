# 0030. Tax invoice page: count cards, search, rep filter and cancelled list (request #149)

**Date**: 2026-12-21
**Status**: Proposed (the owner approved the prototype, board TX03 on the design canvas. Not built. Waits for Ploy to accept #149 in the portal and for the rulings in `## Decisions for the owner`)
**Requests**: #149 (feature request, sales side)

## Summary

The sales team asked for the `/tax-invoices` page to work like their own sheet: three count cards (รอออกใบกำกับ, ออกแล้ว, ยกเลิก) that act as tabs, one search box, one table with eight columns, and a filter on the sales rep so each rep sees only their own. Most of this is a new view over data we already keep. Two parts are real new work: a **cancelled list** (today a cancelled invoice is erased and leaves no readable record) and a **sales rep** on each row that the list can filter by. We recommend one thin change, built in slices from the data up, with the cancelled snapshot first because everything on the ยกเลิก card depends on it.

## Context

Today the page has a queue (`GET /delivery-requests/awaiting-invoice`) and an issued list (`GET /delivery-requests/issued`, newest 100). Voiding (`POST /delivery-requests/{rid}/void-invoice`) calls `clearInvoice`, which sets the round back to FORWARDED and blanks the invoice number, date, total, recorded amount, receipt, attachment, payment state and the frozen customer name, tax ID, branch and address. It writes two events with the reason as free text. After that the round is simply back in the queue, so "cancelled" is not a state anyone can list.

Who can open the page: the account role (queue only, read only, limited to their scope) and holders of the issue grant. Import never. A sales rep cannot open `/tax-invoices`, in the route guard (`canViewTaxInvoices`) or in the Java service (`DeliveryRequestService.invoiceQueue`, `issuedInvoices`). The backend decides, so any change to who can see what is a Java change first.

The prototype is on the shared design canvas as board TX03 with desktop and phone side by side for every state. Purple letters A to K on it are the gaps this spec closes.

## Requirements

**User stories**:
- As a sales rep, I want to see my own งาน that are waiting for a tax invoice, issued, or cancelled, so that I can answer a customer without asking the account team.
- As the person who issues invoices, I want to search by customer, QT, DL, IR number or rep, and see why an invoice was cancelled, so that I can find a งาน fast and fix it.

**Acceptance criteria**:
- **AC-1**: Three count cards (รอออกใบกำกับ, ออกแล้ว, ยกเลิก) act as tabs. The counts follow the search and the rep filter. (A, G, F)
- **AC-2**: The ยกเลิก list shows every voided invoice with the reason, the cancelled invoice number, the cancel date, and the customer, tax ID and branch it was issued to, even after the งาน was issued again. (A, B, E)
- **AC-3**: A void keeps the data needed for AC-2 in a new snapshot table, in the same transaction as the void. Voids made before this change are backfilled from the event text where it can be read, and left with an empty reason where it cannot. (A, B, E)
- **AC-4**: Every row shows the codes the sales team asked for: DL, plus QT and IR numbers, the item lines and the note. (C, D)
- **AC-5**: One search box finds a row by customer name, QT, DL, IR number, invoice number or sales rep. Search runs on the server so it is not limited to the newest 100. (G)
- **AC-6**: A sales rep filter on column 8. Each row carries the rep's id and name. A reviewer can filter by one rep. (F)
- **AC-7**: Queue rows show the payment status and the expected amount. (H, I)
- **AC-8**: A งาน that was cancelled and is back in the queue shows a flag "ยกเลิกแล้ว รอออกใหม่". (J)
- **AC-9**: The access rule for sales reps (K) follows the owner's decision below and is enforced in the Java service, not only in the route guard.
- **AC-10**: The phone layout keeps the same cards and search, one row per card, with a sheet for the filter. Sales screens say งาน, never ดีล.

## Decision

**Chosen option**: build one thin end to end slice at a time, starting with the cancelled snapshot. The page keeps its two existing endpoints and gains one new list endpoint for cancelled invoices. The row shape gains the new fields in place, so older clients keep working.

Rep means the person who owns the งาน (`created_by` on the ticket), with the person who keyed it as a second match, the same rule the shipping report uses (`t.created_by = :owner OR t.keyed_by = :owner`).

**Implementation skills**: none installed for Spring or Flyway (declined in `AGENTS.md`). Follow `backend/AGENTS.md` and `frontend/AGENTS.md`, and the shared components in `frontend/src/components/common`.

## Feature design

**Data model sketch**

New table `sales.invoice_void` (one row per void, never updated, never deleted):

| Column | Type | Source |
|---|---|---|
| void_id | bigint identity, key | generated |
| round_id | bigint, not null, foreign key to `sales.delivery_request` | the round being voided |
| ticket_id | bigint, not null | the round's ticket |
| invoice_number | text, not null | the round's `invoice_number` before `clearInvoice` |
| invoice_date | date | the round's `invoice_date` |
| invoice_total | numeric(14,2) | the round's `invoice_total` |
| customer_name, customer_tax_id, customer_branch | text, nullable | the frozen `invoice_customer_*` columns (V264) |
| reason | text, not null (empty string for backfilled rows with no reason) | the reason the user typed, already required to be 5 characters or more |
| voided_by | bigint, foreign key to employee | the actor |
| voided_at | timestamptz, not null | server time, shown in `Asia/Bangkok` |

Index on `(voided_at desc)` and on `(ticket_id)`. The migration takes the next free number after the highest on `origin/develop` (V291 at the time of writing, so V292 unless another migration lands first), forward only.

**API surface**

| Endpoint | Method | Key inputs | Key outputs | Auth | Key errors |
|---|---|---|---|---|---|
| `/delivery-requests/awaiting-invoice` | GET | `q`, `repId` (new, optional) | existing fields plus qt/ir codes, item lines, note, rep, payment state, expected amount, cancelled flag | account role or grant holder | 403 |
| `/delivery-requests/issued` | GET | `q`, `repId`, `page` | existing fields plus codes, lines, note, tax ID, branch, rep | grant holder (account role: decision 3) | 403 |
| `/delivery-requests/cancelled` (new) | GET | `q`, `repId`, `page` | one row per void: invoice number, date, total, reason, customer, tax ID, branch, codes, rep, voided_at | same as issued | 403 |
| `/delivery-requests/counts` (new) | GET | `q`, `repId` | three counts | same as the lists | 403 |
| `/delivery-requests/{rid}/void-invoice` | POST | reason | unchanged, and now also writes the snapshot row | grant holder | 400 short reason, 409 |

Every new method goes in `hrApi.js` and `mockApi.js` (name the Java class the mock mirrors), then the digests in `docs/api/` are regenerated.

**Value sourcing**

| Action | Value produced or displayed | Source |
|---|---|---|
| Show a row (all cards) | DL code | `displayCode`, already returned (ticket `code`, shape DL-year-seq) |
| Show a row | QT number | the round's `quotationNumber` (RoundDto) |
| Show a row | IR number(s) | `sales.import_request.doc_number` with status ISSUED, read per deal in `SalesDocumentsRepository`. A deal can have several: show the first and a count (decision 6) |
| Show a row | item lines and note | the round's own lines (the same lines the invoice prints) and the round note |
| Show a row | rep id and name | ticket `created_by`, joined to `hr.employee` (the join already exists in the report query) |
| Issued rows | tax ID and branch | frozen `invoice_customer_tax_id`, `invoice_customer_branch` (V264) |
| Cancelled rows | everything about the old invoice | the `invoice_void` row |
| Queue rows | tax ID and branch (so they show before issue) | the customer's accounting code record (`customers.accounting_code`: tax_id, branch) |
| Queue rows | payment status | the deal's payment state (`PAID`, `AFTER_DELIVERY`, `BILLING` in `deliveryRound.js`) read from the round, shown as the existing pill |
| Queue rows | expected amount | the round's computed invoice total from `TaxInvoiceIssuer`, label "ยอดที่คาดไว้". Decision 4 |
| Cancelled flag | re-issue marker | `invoiceVoids(ticketId) > 0` and the round is currently in the queue |
| Counts | three numbers | the same filtered queries as the lists, counted. They follow `q` and `repId` |
| Rep filter options | list of reps | distinct reps present in the three lists the caller may see |
| Backfill | reason, number, amount of old voids | the `TAX_INVOICE_VOIDED` ticket event text and the `DOC_CORRECTION` round event `reason` column. Where the text cannot be parsed, leave the field empty and keep the row |

**Key invariants**
- The snapshot row and the void happen in one transaction. If the snapshot cannot be written, the void fails.
- A snapshot row is never edited or deleted. Money rules are unchanged: `BigDecimal`, `HALF_UP`, `Asia/Bangkok`.
- Counts always equal the number of rows the same filters would list (not capped at 100 for the count, and the lists page instead of cutting at 100).
- Search never widens access. It runs inside the caller's scope.

**Security model**
- Issuer (grant holder): sees every row on all three cards, with rep filter.
- Account role: as today, queue only and read only, inside their scope, unless decision 3 widens it.
- Import role: never.
- Sales rep: no access today. The recommendation for K is under decision 1. If accepted, the Java service allows a rep to read the three lists only for deals where `created_by` or `keyed_by` is that rep, read only, with the rep filter fixed to themself and no void or issue actions.
- The route guard and the Java service change together and a test proves a rep cannot see another rep's row.

**Critical test scenarios**
- Void then list: voiding an invoice adds one cancelled row with the reason, number, customer and tax ID, and the queue row carries the flag. Verifies **AC-2, AC-3, AC-8**.
- Void inside a failing transaction leaves no half state. Verifies **AC-3**.
- Search by each of customer, QT, DL, IR, invoice number and rep returns the same row, and a search for text that matches nothing returns zero and zero counts. Verifies **AC-1, AC-5**.
- Rep filter returns only that rep's rows on all three cards, and counts match. Verifies **AC-1, AC-6**.
- A sales rep calling the issuer endpoints for someone else's deal gets 403 or an empty list, as decided. Verifies **AC-9**.
- A reviewer on a 360 wide phone can use the cards, search and filter. Verifies **AC-10**.

## Build plan

Tracer Bullet, thin end to end slices, each shown running on the demo data before the next starts.

1. **Cancelled list (A, B, E, J)**. Migration for `invoice_void`, write the snapshot in the void transaction, backfill from events, `GET /delivery-requests/cancelled`, the ยกเลิก card and the re-issue flag on queue rows. Satisfies AC-2, AC-3, AC-8.
2. **Codes and lines on the rows (C, D)**. Add QT, IR, item lines and note to the queue, issued and cancelled DTOs, and the eight column table. Satisfies AC-4.
3. **Rep and search (F, G)**. Rep id and name on the DTOs, `q` and `repId` on the endpoints, counts endpoint, the cards as tabs. Reuse the search component from the finance worklist (FS1) once it lands on `develop`. If it has not landed, write this one small and let it be replaced, not a second copy kept. Satisfies AC-1, AC-5, AC-6.
4. **Payment status and expected amount on the queue (H, I)**. Satisfies AC-7. Needs decision 4 first.
5. **Phone layout (AC-10)** is built inside each slice above, not as a last step.
6. **Rep access (K)**. Only after decision 1. Java rule and route guard together. Satisfies AC-9.
7. Digests in `docs/api/`, mock twins, and a short entry in the What's New page.

## Decisions for the owner

1. **K, can a sales rep open this page?** Recommendation: **yes, read only, their own งาน only** (deals they own or keyed, the same rule as the shipping report), with no issue, void or file actions. It gives the reps what they asked for without giving them any power over invoices, and the rule already exists in the report. Runner up: do not open the page, and show the same three cards inside the shipping report instead. This is the owner's decision.
2. **What does "sales rep" mean for a row?** Recommendation: the owner of the งาน, matching keyed by as a second way to find it.
3. Should the account role also see ออกแล้ว and ยกเลิก? Recommendation: yes, read only, same scope as today's queue.
4. Show the expected amount on queue rows? Today the queue hides money on purpose. Recommendation: show it, read only, labelled as expected.
5. The request hides the invoice number on the cancelled card. The prototype shows the cancelled number struck through under the reason. Recommendation: keep it, it is how someone finds the paper copy.
6. Is "IR" the import request number (IR-…)? A deal can have several. Recommendation: show the first and "+n".
7. The queue is grouped by due date today. Recommendation: replace the groups with a date tag on each row, sorted by due date.
8. Row actions (issue, attach or replace file, slip, cancel menu) stay in the last column and the ⋯ menu.
9. The issued and cancelled lists page through all rows, with the newest first, instead of cutting at 100.

## Consequences

- One new table and one migration. Forward only, so a mistake is fixed by a later migration.
- The void now writes one more row. If the backfill cannot read an old event, that cancelled row has an empty reason, which the screen shows as "ไม่มีเหตุผลเดิม".
- The list DTOs grow. The mock and the digests move with them.
- Search over four document types needs joins, so the list queries are measured with `npm run speed:time` after slice 3.
- Opening the page to reps (decision 1) is the only change to who can see money on invoices. It is deliberately separate in the build plan.

## Follow-up

- Process: Ploy accepts or declines #149 in the portal before any build starts (`docs/problem-requests/AGENTS.md`).
- The prototype is board TX03 on the "GL&R Portal Prototype" design canvas, page ใบกำกับภาษี. The gap notes sit beside it.
- A separate standalone prototype copy exists and can be deleted by the owner.

## Rationale

The cancelled list cannot be built without a snapshot, because the void erases the data on purpose. So the snapshot comes first and is written in the void transaction. The rest is read only widening of rows we already return. One search component across the finance worklist and this page avoids two behaviours for the same box.
