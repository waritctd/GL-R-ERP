# 0014. Tax invoice name chosen by sales on each delivery round

**Date**: 2026-12-04
**Status**: Proposed

## Summary

One job can carry three different names: the one on the quotation, the one on the deposit notice (ใบแจ้งยอด) and the one on the tax invoice (ใบกำกับภาษี). Today the system reuses one name for all of them, so accounting sees names that do not match. With this change the sales rep picks the tax invoice customer on each "ขอออกใบกำกับ / ส่งของ" request, the name is frozen when the tax invoice is confirmed, and the finance page lists every document's name side by side.

## Context

Accounting raised this on 2026-12-04. Their rule: a quotation, a deposit notice and a tax invoice on the same job may each go out in a different name, case by case. The sales rep tells the delivery team which name the tax invoice takes at the moment they ask for a delivery slot. That step happens by word of mouth today.

How the system works today:
- `DepositNoticeService.quotationBuyer` gives one buyer per quotation: the เรียน chosen on the job's documents, else the quotation's party customer, else the job's customer.
- A delivery round (`sales.delivery_request`) stores no name. It reads that same buyer each time it is shown (`DeliveryRequestService.buyerName`, `toDto`), so the issuer copies the deposit notice's name into Express.
- The finance job page shows only the job's customer in its summary card. A differing name appears only as small text on the deposit notice row.

A read only check of production on 2026-12-04 found jobs that carry three different names, some after a hand edit of the deposit notice. This repository is public, so names, document numbers and counts per job are not recorded here.

If nothing changes, the tax invoice name keeps travelling outside the system, and accounting cannot check a tax invoice against the name the job shows.

## Requirements

**User stories**:
- As a sales rep, I want to state who the tax invoice goes to when I ask for a delivery round, so the issuer does not have to ask me.
- As the tax invoice issuer, I want the exact customer details for this round, so I can type them into Express without guessing.
- As accounting, I want to see every document's name on the job page, so I can match payments and tax invoices to the right party.

**Acceptance criteria**:
- **AC-1**: A round has no tax invoice customer until sales picks one. `send` refuses a round with none (409, Thai message), checked on the round read again after the job lock. The sheet marks the field required and shows no buyer line until a pick exists.
- **AC-2**: The sheet offers one tap choices, each shown once even when two sources give the same customer, with nothing selected in advance:
  - the job's customer;
  - the round quotation's party customer (new engine quotations only);
  - the เรียน of the newest ISSUED deposit notice for that quotation;
  - the customer of the newest other round of this same job that has a pick or a frozen copy (an add on order counts its own rounds only).
- **AC-3**: Sales users who may create quotations also get the customer list search and the add a new customer form. The chooser is the deposit notice's chooser exported without its reset item. Other users who may write rounds (the CEO, delivery grant holders) get the one tap choices only.
- **AC-4**: Sales may change the pick only while the round is DRAFT or RETURNED. Any other status returns 409.
- **AC-5**: When `update` changes a round's quotation from one quotation to a different one, a pick that came from the quotation's party customer or that quotation's deposit notice is cleared. A pick of the job's customer or a previous round's customer stays. `send` filling an empty quotation is not a change.
- **AC-6**: One round buyer rule serves every place that shows a round's buyer: the sheet, the rounds panel, the tax invoice step (name, tax id, branch and address, each with a copy button), the invoice queue, the issuer's issued list, the warehouse trip lists, and the notification texts sent on forward and send. `customerFromDeal` is false whenever a pick or a frozen copy exists.
- **AC-7**: On tax invoice confirmation the round stores a frozen copy of the buyer's name, tax id, branch and address (the address without the branch). It copies the picked customer when one exists. Otherwise it copies today's derived buyer, so an INVOICED round never has an empty copy. Later customer edits do not change an invoiced round. A void clears the copy and keeps the pick.
- **AC-8**: The issuer may send a FORWARDED round back to sales with a reason (FORWARDED to RETURNED), so a wrong name found after a void can be fixed by sales.
- **AC-9**: When a tax invoice PDF is attached or replaced on a round and its text layer gives a buyer that differs from the round's buyer, the response carries a warning naming both. The issuer may still confirm. A scanned PDF gives no warning. The warning is not stored.
- **AC-10**: A credit note for a tax invoice takes its customer from that round's frozen copy, matching the invoice number the same way its uniqueness does (trimmed, upper case). A frozen copy always wins, even when it equals the job's customer.
- **AC-11**: The finance job page summary card lists the name on each document of the job, marking each name that is not the job's customer:
  - the payable quotation;
  - each ISSUED deposit notice;
  - each ISSUED remaining invoice;
  - each round past DRAFT, labelled by its tax invoice number once confirmed, else "รอบส่งที่ N".
- **AC-12**: Deposit notice and remaining invoice naming do not change. A round's own remaining invoice may name a different party from its tax invoice; the finance list shows both.
- **AC-13**: Only a user who may write the job's delivery rounds (`canWriteDeliveryRounds`) can set the pick. The warehouse role receives the buyer's name and address, never tax id, branch or choices (the address was added by feedback #119, owner decision of 2026-12-08, so the warehouse knows whose name the invoice is in and where it goes). Account and issuer reads never include DRAFT rounds.
- **AC-14**: The existing forwarded and invoiced rounds get their customer from the tax invoice the issuer attached (table in Migration plan). Existing drafts stay empty.

## Options considered

### Option 1: Sales picks the tax invoice customer on each round

A nullable customer link on the round, set in the request sheet, frozen when the tax invoice is confirmed.

**Pros**:
- Matches when and where sales already gives the name.
- Each round can differ, which split invoicing needs.
- Small: one table gains columns, no new table.

**Cons**:
- One more required field on every request.
- A round with a pick no longer follows a later change of the deposit notice's เรียน.

### Option 2: Force the deposit notice name to equal the tax invoice name

Keep one name per quotation and make sales issue the deposit notice in the tax invoice name.

**Pros**:
- No schema change. One name to explain.

**Cons**:
- Accounting states the names really do differ in some cases, so real jobs could not be recorded.
- The hand edit would still be needed.

### Option 3: The issuer picks the name when issuing

Sales picks nothing. The issuer chooses the customer at the tax invoice step.

**Pros**:
- Sales has nothing extra to fill.

**Cons**:
- The issuer does not know the customer's wish, so the phone call stays.
- The warehouse and the trip lists show a guessed name until issue time.

## Decision

**Chosen option**: Option 1: Sales picks the tax invoice customer on each round

Each delivery round carries its own tax invoice customer, picked by sales in the request sheet with no default, frozen at tax invoice confirmation, correctable through a send back, and shown to accounting next to the other document names.

**Implementation skills**: `frontend-design` (`.agents/skills/frontend-design/`) · `ui-revamp` (`.agents/skills/ui-revamp/`)

## Rationale

The person who knows the name is the sales rep, and the moment they know it is the delivery request. Putting the field there removes the word of mouth step without changing anyone's job. Option 2 fails on the real cases in production. Option 3 moves the question to the person least able to answer it.

No default was the owner's choice: a default would let the old deposit notice name slide through unnoticed, which is the exact failure seen here. The one tap choices keep that cost to a single tap.

The frozen copy exists because a tax invoice is a legal document: what the system shows for an issued invoice must not move when someone later corrects a customer record. Writing the text columns at pick time instead was considered. It is simpler, but it loses the customer id the previous round choice needs and lets stale data in before issue. The send back step keeps sales the only writer of the pick instead of widening write access to the issuer.

## Feature design

**Data model sketch** (`sales.delivery_request`, one forward migration `V264`):

| Column | Type | Rule |
|---|---|---|
| `invoice_customer_id` | `BIGINT NULL REFERENCES customers.customer(customer_id) ON DELETE RESTRICT` | The pick. Required to send. |
| `invoice_customer_source` | `TEXT NULL CHECK IN ('DEAL','QUOTATION','DEPOSIT_NOTICE','PREVIOUS_ROUND','LIST')` | Where the pick came from, for the AC-5 clearing rule. |
| `invoice_customer_name` | `TEXT NULL` | Frozen at confirm, cleared at void. |
| `invoice_customer_tax_id` | `TEXT NULL` | Same. |
| `invoice_customer_branch` | `TEXT NULL` | Same. Null for a person's tax id (`CustomerPrintRule.branch`). |
| `invoice_customer_address` | `TEXT NULL` | Same, without the branch. |

One round points to at most one customer; one customer can be on many rounds. Rollback: redeploy the backend from before `V264` first, then drop the six columns. The migration's own header gives only the drop; this order, and the data loss noted under the data fill below, are the full instruction.

**State transitions**:
- New: `FORWARDED → RETURNED` by the issuer with a reason (`sendBackForwarded`). It clears nothing.
- The pick is writable in `DRAFT` and `RETURNED`.
- The frozen copy is written on `FORWARDED → INVOICED` and cleared on void (`INVOICED → FORWARDED`).

**API surface** (existing endpoints extended unless marked new):

| Endpoint | Change | Auth | Key errors |
|---|---|---|---|
| `update` | `UpdateRequest` gains `invoiceCustomerId: Long`, `invoiceCustomerSource: String`, `clearInvoiceCustomer: Boolean` | `canWriteDeliveryRounds` | 400 unknown customer or source, 409 not editable |
| `send` | refuses when `invoice_customer_id` is null, checked on the locked, re-read round | same | 409 `เลือกลูกค้าที่จะออกใบกำกับภาษีก่อนส่ง` |
| `sendBackForwarded` (new) | `POST` on a round, body `{ reason }`, FORWARDED to RETURNED, notifies the requester | issuer (same gate as `confirmInvoice`) | 403, 409 not FORWARDED, 400 empty reason |
| `list` → `RoundDto` | adds `invoiceCustomerId`, `invoiceCustomerSource`, `customerAddress` and `invoiceNameChoices[]` (`customerId`, `name`, `source`). Choices only on editable rounds. `customerName` is null on an editable round with no pick. Every `RoundDto` construction, `priceFree` included, sets the new fields. | existing | none |
| `attachTaxInvoice`, `replaceInvoiceFile` | `TaxInvoiceUpload` gains `buyerMismatch` (`pdfName`, `pdfTaxId`, `roundName`, `roundTaxId`) or null | issuer | none |
| `issuedInvoices` | `IssuedInvoiceItem.buyerName` reads the frozen name | issuer | none |
| finance job (`FinanceDealDto`) | adds `documentNames[]` (`kind`, `label`, `name`, `differsFromDeal`) | existing finance scope | none |

`hrApi.js` and `mockApi.js` change together; the mock mirrors the pick shape and keeps the warehouse nulls. Regenerate `docs/api` (ApiSurface, ResponseField) and `ui-reachable.json`.

**Round buyer rule** (`DeliveryRequestService.roundBuyer(round, summary)`, the one function every caller uses, replacing `buyerName(s, quotationNumber)`; `buyerNameOfRound` and `DeliveryTripService` go through it):
1. INVOICED with a frozen copy → the four frozen columns.
2. Has a pick → the live `customers.customer` row, printed by `CustomerPrintRule` as the deposit notice prints its เรียน.
3. Editable with no pick → no name (null).
4. Otherwise → `quotationBuyer` as today (old rounds and the safety net).

**Value sourcing**:

| Action | Value | Source |
|---|---|---|
| Choice | job customer | `sales.ticket.customer_id` |
| Choice | quotation customer | `findQuotationPartyCustomerId(ticketId, quotationNumber)`. None for a legacy or pricing request quotation. With no quotation on the round, the only approved quotation when exactly one exists, else none. |
| Choice | deposit notice เรียน | the newest `ISSUED` deposit notice for that quotation: `addressee_customer_id`, else the quotation customer |
| Choice | previous round | `invoice_customer_id` of this ticket's other rounds, newest `round_no` first |
| Round buyer | name, tax id, branch, address | the round buyer rule above |
| Frozen copy | four columns | at `confirmInvoice`: the picked customer row, else `quotationBuyer`. Address via `CustomerPrintRule` without the branch, branch via `CustomerPrintRule.branch`. |
| PDF buyer | name, tax id | the text layer between the line starting `ลูกค้า <code>` and the first `เลขประจำตัวผู้เสียภาษี` after it. The line after `ลูกค้า` is the name; the 13 digits on that label line are the tax id. GL&R's own tax id in the seller header comes before the block and is never read. |
| Mismatch | boolean | tax ids differ when both exist; else names differ after removing spaces, `คุณ`, `บริษัท`, `จำกัด`, `บจก.`, bracketed branch text and Thai tone marks (the PDF text layer drops them) |
| Credit note customer | name, tax id, address | the frozen columns of the round where `upper(btrim(invoice_number)) = upper(btrim(:n))`, the address with the branch folded in; else today's rule |
| Finance names | payable quotation | `FinanceDealService.findPayableQuotation` customer name and party customer id |
| Finance names | deposit notices, remaining invoices | `ISSUED` rows: stored `customer_name`; id = `addressee_customer_id`, else the quotation party customer |
| Finance names | rounds | rounds with status other than `DRAFT`: name and id by the round buyer rule; label = `invoice_number` when set, else `รอบส่งที่ <round_no>` |
| Finance `differsFromDeal` | boolean | customer ids differ when both are known; else names differ after collapsing spaces |

**Key invariants**:
- A round in `SENT`, `FORWARDED` or `INVOICED` created after this change has `invoice_customer_id`.
- An `INVOICED` round has a non-null `invoice_customer_name`. Every other status has all four frozen columns null.
- The pick changes only in `DRAFT` and `RETURNED`.

**Concurrency**: picking and sending hold the job lock the round writes already take. Freezing reads the customer row without a lock; a customer edit landing at the same moment may or may not be in the copy. This is accepted.

**Security model**:
- The pick is written only through `update`, behind `canWriteDeliveryRounds` (unchanged gate). The new send back uses the issuer gate `confirmInvoice` already checks.
- Reads keep today's scoping: the warehouse sees the name and address (feedback #119), and account and issuer lists exclude drafts.
- This changes who may write a row's field, so it ships a real database integration test through the real service, written the wrong way round, with a mutation check, per `CLAUDE.md`.

**Critical test scenarios**:
- **Happy path**, verifies **AC-1**, **AC-2**, **AC-6**, **AC-7**: sales taps a choice and sends; the issuer sees that customer and confirms; the frozen copy is stored; the trip list and notifications name the same customer.
- **No pick**, verifies **AC-1**: the sheet shows no buyer line; send returns 409 and the round stays editable.
- **Not editable**, verifies **AC-4**: a pick change on SENT, FORWARDED or INVOICED returns 409.
- **Quotation switch**, verifies **AC-5**: a quotation sourced pick is cleared; a job customer pick stays; send filling an empty quotation keeps the pick.
- **Customer renamed after confirm**, verifies **AC-7**: the invoiced round shows the frozen name. A void clears the copy and keeps the pick.
- **No pick at confirm**, verifies **AC-7**: a round forwarded before deploy freezes from today's buyer, and records that buyer (the quotation's party customer, else the job's customer) as the round's pick, so a later round is offered it as the previous round's name.
- **Wrong name**, verifies **AC-8**: void, issuer sends back with a reason, sales repicks, sends, issuer confirms.
- **PDF check**, verifies **AC-9**: an attached PDF with another tax id gives the warning and confirm still works; a scanned PDF gives none; a replaced file is checked again; GL&R's own tax id never triggers it.
- **Credit note**, verifies **AC-10**: found by an invoice number in other case and spacing, it prints the frozen customer.
- **Finance names**, verifies **AC-11**: a job with three names lists all and marks the two that differ.
- **Other documents unchanged**, verifies **AC-12**: deposit notice and remaining invoice golden files are unchanged.
- **Auth, the wrong way round**, verifies **AC-13**:
  - a sales rep keying another job gets 403 on the pick;
  - the import role gets 403;
  - a non issuer gets 403 on send back;
  - a warehouse read carries the address but no tax id, branch or choices (feedback #119);
  - account and issuer lists contain no DRAFT round and no choices.
- **Backfill**, verifies **AC-14**: after the fill, each filled round shows the name on its tax invoice.

## Build plan

Tracer Bullet: each slice runs end to end and is shown working before the next. A UI prototype of the sheet field, the issuer's send back and the finance name list is shown to the owner before slice 1 is built.

1. Migration `V264` adding the six columns, satisfies **AC-1**, **AC-7**
2. **Slice 1, the pick:**
   - `UpdateRequest` fields and the AC-5 clearing rule;
   - the `send` refusal under the lock;
   - `RoundDto` fields and choices, null name when unpicked;
   - export the chooser without reset, and the sheet field with one tap choices;
   - authz integration test.

   Satisfies **AC-1**, **AC-2**, **AC-3**, **AC-4**, **AC-5**, **AC-13**
3. **Slice 2, the buyer everywhere:**
   - `roundBuyer` replaces `buyerName`;
   - it covers `buyerNameOfRound`, the trips, the forward and send notifications, the invoice queue and the issued list;
   - `customerFromDeal`;
   - the address copy button in the tax invoice step.

   Satisfies **AC-6**
4. **Slice 3, freeze and correct:**
   - write the copy in `confirmInvoice` (with the no pick fallback);
   - clear it in `voidInvoice`;
   - `sendBackForwarded` with its button;
   - the credit note reads the copy.

   Satisfies **AC-7**, **AC-8**, **AC-10**
5. **Slice 4, finance:** `documentNames` in `FinanceDealService` and the name list in the summary card. Satisfies **AC-11**, **AC-12**
6. **Slice 5, PDF check:** the reader extracts the buyer block, and attach and replace return the warning. Satisfies **AC-9**
7. Data fill for existing rounds, an owner approved step at deploy, satisfies **AC-14**

## Consequences

**Positive**:
- The tax invoice name is recorded by the person who knows it, once, where it is needed.
- Accounting sees every name on one card.
- Issued tax invoices keep their name for good, and a wrong name has a defined way back.

**Negative / tradeoffs**:
- Sales has one more required tap on every request.
- Changing the deposit notice's เรียน no longer changes a round that already has a pick.
- A round's remaining invoice and tax invoice may name different parties. That is allowed, and only the finance list shows it.
- This is a sales contract and schema change: `UpdateRequest`, `RoundDto`, `TaxInvoiceUpload`, `IssuedInvoiceItem`, `FinanceDealDto`, one new endpoint and `sales.delivery_request` all change. The `docs/api` digests must be regenerated.

**Neutral**:
- The backend image deploys before the frontend merge reaches `main`.
- The PDF check only works on Express PDFs with a text layer. Scans pass silently.
- A future customer merge must repoint `invoice_customer_id`; the foreign key blocks deleting a customer a round uses.

## Follow-up

- [ ] Questions about particular production rounds and customer records are kept with the data fill list, outside this repository.

## Migration plan

**Strategy**: one deployment, no flag. The columns are nullable, so old rows keep working through rule 4 of the round buyer rule.

**Phases**:
1. Deploy the backend image with `V264`.
2. Run the data fill once (owner approved, after a table backup). Set `invoice_customer_id`, with source `LIST`. For invoiced rounds, also set the four frozen columns to the values printed on the tax invoice the issuer attached.
3. Merge the frontend.

**Data fill**: the per round list holds customer data, so it is not kept in this public repository. The owner holds it.

**Rollback**: to undo only the data fill, set the six columns to null for the rounds the fill wrote, and only those: keep the fill's list of round ids. The new backend reads a null pick as an unpicked round, so this is safe while it runs. It does lose data: an invoiced round with no frozen copy shows, and credits against, the buyer derived from its quotation again, and a round confirmed after the deploy keeps a copy no fill can recreate. So save the six columns of those rounds before nulling them. To remove the feature, first redeploy the backend image from before `V264` and the matching frontend, then drop the columns. Dropping them while the new backend still runs breaks every round read and write.

**Risks**: a round invoiced between the check and the deploy is not in the list. It still gets a frozen copy through the no pick fallback (AC-7), but compare the round list again before running the fill.
