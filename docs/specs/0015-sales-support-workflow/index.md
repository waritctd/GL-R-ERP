# 0015. Sales support workflow: shipping, rights, job path, documents

**Date**: 2026-12-09
**Status**: Proposed

## Summary

Sales Support does the paperwork for every sales job, and the warehouse runs delivery, but the portal still treats both as side roles. This spec turns the agreed proposal into nine slices that each run from the database to the screen. Shipping goes first, because the warehouse is waiting (request 120). Then per person rights move from loose flags into one table with history. Then the job page gets a path card, the sales documents page gets three tabs, and the deposit notice learns the Express tax invoice number.

## Structure

One file. Each slice in `## Build plan` is built, shown working and pushed on its own. The reasoning is in [rationale.md](rationale.md).

## Requirements

Rulings already made by the owner. Do not reopen them.

- R1. Confirming money from a slip stays with accounting and the CEO. Sales Support sees the queue and the result, and may attach a new slip after one is sent back.
- R2. Checking a round, issuing its tax invoice and shipping it are not a fixed sequence. The warehouse may prepare and ship while the invoice is still being issued.
- R3. The invoice queue is ordered by the planned ship date, nearest first.
- R4. A rep sees only their own jobs, as today.
- R5. Only the CEO and the system admin may give or remove a person's rights. Every change is logged with who and when.
- R6. A change of delivery status sends the rep a bell notice. A cancelled round or a corrected document also sends an email.
- R7. The Express tax invoice number for money paid in advance (AI) is recorded on the deposit notice, and on the remaining balance notice when one is issued for it. Sales Support and accounting may enter or fix it at any time. Every change is kept.
- R8. The Express documents list is for accounting, the CEO and Sales Support. Ordinary reps do not see it.
- R9. "Done in Express" is a tick only. No receipt number is typed.

Acceptance criteria

- AC-1. A round with an issued tax invoice shows the invoice number first in every outbound list and in the round header.
- AC-2. A warehouse planner can open a round that waits for its invoice and read its lines. No new action appears there.
- AC-3. On forwarding a round the planner may enter a planned ship date. A past date is refused. The date shows on the invoice queue and on the waiting rows, and the queue sorts by it, empty dates last.
- AC-4. A round carries one delivery status out of six: by delivery round, pickup at warehouse, pickup at showroom, document corrected, cancelled, other. The job's writers and the planner may set it. Only the planner may cancel, and a reason is required. Document corrected requires a reason.
- AC-5. Every status change, correction and cancel is kept as a row with actor, time and reason. Nothing is overwritten.
- AC-6. The rep who asked for the round gets a bell notice on each change, and an email on cancel and on correction.
- AC-7. A shipping report lists rounds with invoice number, customer or project, date requested, status, ship date, remark for the drivers and the count of corrections. It can be filtered by status and date, and it is sorted by ship date.
- AC-8. Opening an invoice number shows what sales asked for, every correction in date order, and all files of the round.
- AC-9. Rights are read from one table through one policy class. During the change both the table and the old flags are honoured. After one release on the table alone, the flag columns are dropped.
- AC-10. The CEO and the system admin can give and remove a capability set on a person from a screen. The screen shows the history.
- AC-11. The job page shows a path card with the steps of the job, the current step, who acts next and what blocks it. Import sees only the import steps. Warehouse sees only the shipping steps and no prices.
- AC-12. The sales documents page has three more tabs: slips waiting (read only for Sales Support), tax invoices (read only list of AI and IV numbers), and money received with a documents button per row.
- AC-13. A deposit notice or remaining balance notice can hold an AI number, date and file. A notice with an AI and no confirmed money shows "ออก AI แล้ว รอรับเงิน".
- AC-14. A received payment can be ticked "ทำใน Express แล้ว" by Sales Support or accounting, and unticked. Who and when is kept.

## Decision

Build in this order. Each slice is one branch from `origin/develop`.

| Slice | What | Migration | Backend | Size |
|---|---|---|---|---|
| S1 | Invoice number first, open a waiting round, planned ship date | yes | yes | patch, in flight on `fix/120-warehouse-invoice-no-and-waiting-detail` |
| S2 | Delivery status, history, notices | yes | yes | minor |
| S3 | Shipping report | no | yes | minor |
| S4 | Invoice detail page | no | yes | minor |
| S5 | Grants table, backfill, one policy class, read from both | yes | yes | patch, nothing visible |
| S6 | Rights screen for CEO and system admin | no | yes | minor |
| S7 | Job path card | no | yes | minor |
| S8 | Sales documents tabs | no | yes | minor |
| S9 | AI number on notices, Express tick | yes | yes | minor |
| S10 | Drop the old flag columns | yes | yes | patch, one release after S6 is live |

Implementation skills: develop, check, test.

## Feature design

### S1. Patch for request 120

- Column `sales.delivery_request.planned_ship_date DATE NULL`.
- `POST /api/delivery-requests/{rid}/forward` takes optional `{ plannedShipDate }`. Whoever may forward may set it. A date before today in Asia/Bangkok is refused with 400.
- The date is returned on the round, on the invoice queue item and on the warehouse `RoundItem`. Queue order: `planned_ship_date` ascending with nulls last, then the order it has today.
- Screen label: "คิวส่ง" followed by the date in Buddhist era.

### S2. Delivery status and history

Data model

- `sales.delivery_request.ship_status TEXT NULL`, CHECK in `BY_ROUND`, `PICKUP_WAREHOUSE`, `PICKUP_SHOWROOM`, `DOC_CORRECTED`, `CANCELLED`, `OTHER`. Null means not chosen yet.
- `sales.delivery_request.ship_remark TEXT NULL`, at most 500 characters. This is the remark for the drivers.
- New table `sales.delivery_request_event`: `event_id BIGSERIAL PK`, `delivery_request_id BIGINT NOT NULL FK`, `kind TEXT NOT NULL` CHECK in `STATUS_SET`, `DOC_CORRECTION`, `CANCEL`, `ship_status TEXT NULL`, `reason TEXT NULL` (5 to 1000 characters when present), `actor_id BIGINT NOT NULL FK hr.employee`, `actor_name TEXT NOT NULL`, `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`. Index on `(delivery_request_id, created_at)`. Rows are only inserted.
- `customer_pickup` stays. Setting a pickup status sets it true, setting `BY_ROUND` sets it false, in the same transaction, so spec 0004 keeps working.

Rules

- `PATCH /api/delivery-requests/{rid}/ship-status` with `{ shipStatus, reason?, remark? }`.
- Who: anyone for whom `ticketService.canWriteDeliveryRounds` is true, and the warehouse planner (`WarehouseStaff.isPlanner`).
- `CANCELLED`: planner only, reason required. A cancelled round is taken off any open trip. It does not change the round's document status, so an issued invoice stays issued until the issuer voids it.
- `DOC_CORRECTED`: reason required.
- `void-invoice` and `replace-invoice-file` now take a required `reason` and write a `DOC_CORRECTION` event. They do not change `ship_status`.
- Every accepted call writes one event row.
- Notice: bell to the round's `requested_by` and to the job owner when different, link `/tickets/{id}?tab=ship`. Email as well for `CANCEL` and `DOC_CORRECTION`, through the existing sales notification mail router. No notice to the actor.
- New `TicketEventKind` values: `DELIVERY_STATUS_CHANGED`, `DELIVERY_CANCELLED`, `DELIVERY_DOC_CORRECTED`.

Screen

- Warehouse outbound rows and the round view get a status picker (six choices) and the remark field. Reason is asked in a small sheet for the two kinds that need it.
- The job's ส่งของ tab shows the same status and lets the job's writers pick it. Cancel is shown only to the planner.

### S3. Shipping report

- `GET /api/delivery-requests/report?from&to&status&q&page&size`. Rounds that are not `DRAFT`.
- Row: `deliveryRequestId`, `ticketId`, `displayCode`, `invoiceNumber`, invoice customer name, project name, `sentAt` (date sales asked), `shipStatus`, `plannedShipDate`, trip date when planned, `shipRemark`, `correctionCount` (count of `DOC_CORRECTION` events), `cancelled`.
- Order: ship date ascending, nulls last. Page size 50.
- Who reads: planner and other warehouse staff, tax invoice issuers, accounting, CEO, holders of read all sales. A rep reads only rows of jobs they may read. Import does not read it.
- Screen: a tab "รายงานขนส่ง" on the การขนส่ง page, laid out like the sales documents lists. Status chips, a badge "แก้ไข n ครั้ง", filters for status and date range. The invoice number is a link to S4. No prices on this page.

### S4. Invoice detail page

- `GET /api/delivery-requests/{rid}/detail`: the round with its lines, the invoice customer block, delivery place and contacts, payment state, the event list from S2 oldest first, and the round's files.
- Same readers as S3, and the same row rule for reps.
- Screen: route `/shipping/rounds/:rid`. Three blocks: what sales asked for, history, files. Read only. Line prices are hidden for warehouse roles.

### S5. Grants table and one policy class

Data model

- New table `hr.employee_grant`: `grant_id BIGSERIAL PK`, `employee_id BIGINT NOT NULL FK`, `capability TEXT NOT NULL` CHECK in `CREATE_QUOTATION`, `MANAGE_ALL_SALES_DOCUMENTS`, `READ_ALL_SALES`, `ISSUE_TAX_INVOICE`, `ISSUE_BILLING_NOTE`, `SEE_SHOWROOM_ORDERS`, `granted_by BIGINT NULL FK`, `granted_at TIMESTAMPTZ NOT NULL DEFAULT now()`, `revoked_by BIGINT NULL FK`, `revoked_at TIMESTAMPTZ NULL`, `note TEXT NULL`. Partial unique index on `(employee_id, capability)` where `revoked_at IS NULL`.
- The migration copies every true flag into a grant row with `granted_by` null and note `backfill`.
- `is_operator` is not a right and stays a column.

Code

- New `auth/Capability` enum and `auth/EmployeeGrants` with `has(employeeId, capability)`. It returns true when an active grant row exists or the old column is true. Only active employees count.
- Every reader listed in the rationale file moves to `EmployeeGrants`. No rule changes: for example `MANAGE_ALL_SALES_DOCUMENTS` still only takes effect for the sales roles, and `ISSUE_TAX_INVOICE` still excludes import.
- Capability sets are a code constant, not a table: `SALES_OPERATIONS` = manage all sales documents, read all sales, issue tax invoice, issue billing note.
- The session DTO and the frontend user object keep their field names.

### S6. Rights screen

- `GET /api/admin/grants` (people with any active grant, plus search by name), `GET /api/admin/grants/{employeeId}` (active grants and full history), `POST /api/admin/grants/{employeeId}` with `{ capabilities[] | set, note? }`, `DELETE /api/admin/grants/{employeeId}/{capability}`.
- Who: role `ceo`, or `EmployeeAuthRepository.isAdmin`. Nobody may change their own grants.
- A grant writes a row. A removal sets `revoked_by` and `revoked_at` and also sets the old flag column false while S10 has not shipped.
- Screen: a page under the CEO settings area. A person's row shows the sets and single rights as switches, and a history list below.

### S7. Job path card

- `GET /api/tickets/{id}/path` returns ordered steps: `key`, `no`, `phase`, `label`, `lane` (sales, support, account, import, warehouse), `state` (`DONE`, `CURRENT`, `WAITING`, `SKIPPED`), `doneAt`, `doneByName`, `blockedBy` (short text or null), `link` (where to act, or null).
- The steps and their order are the eighteen in the proposal. The service derives each state from data that exists: the deal stage, quotation approval, deposit notice and its receipt, import request, remaining invoice, delivery rounds and their status, receipts, close.
- Filtering by reader is done in the service: import gets steps of the import lane and the steps next to them, warehouse gets the shipping steps and no amounts, a rep gets the full path of their own job.
- Screen: a card at the top of the ภาพรวม tab. On a phone it is a vertical list that opens at the current step. Tapping a step goes to its `link`.

### S8. Sales documents tabs

- สลิปรอยืนยัน: reads the existing payment slip list. Sales Support sees rows of all jobs with status waiting or sent back. No confirm button. A sent back row has "แนบสลิปใหม่".
- ใบกำกับภาษี: `GET /api/sales-documents/tax-invoices?from&to&q`. One list of AI numbers (from S9) and IV numbers (from delivery rounds) with job, customer, date, amount where known, and money state. Read only.
- รับเงินแล้ว: `GET /api/sales-documents/received?from&to&q`. One row per receipt with job, customer, amount, date, the Express tick (S9), and a เอกสาร button that opens the existing Express documents set for that job.
- Who: accounting, CEO, and holders of `MANAGE_ALL_SALES_DOCUMENTS`. An ordinary rep does not get these three tabs.
- S8 ships the money received tab without the tick column if S9 is not live yet.

### S9. AI number on notices and Express tick

Data model

- On `sales.deposit_notice` and `sales.remaining_invoice`: `ai_number VARCHAR(60) NULL`, `ai_date DATE NULL`, `ai_attachment_id BIGINT NULL`.
- New table `sales.notice_ai_event`: `event_id`, `notice_kind` (`DEPOSIT`, `REMAINING`), `notice_id`, `ai_number`, `ai_date`, `ai_attachment_id`, `actor_id`, `actor_name`, `created_at`. Insert only. One row per save, including a clear.
- On `sales.payment_receipt`: `express_done_at TIMESTAMPTZ NULL`, `express_done_by BIGINT NULL`.

Rules

- `PUT /api/deposit-notices/{id}/ai` and `PUT /api/remaining-invoices/{id}/ai` with `{ aiNumber, aiDate, attachmentId? }`. Empty number clears it. Only on an issued notice.
- `POST /api/payment-receipts/{id}/express-done` and `DELETE` on the same path.
- Who for both: accounting, and holders of `MANAGE_ALL_SALES_DOCUMENTS`. Always editable.
- AI numbers are not forced unique, because one Express document may cover two notices. The screen warns when the same number is already on another job.
- A notice with an AI number whose money is not confirmed is shown as "ออก AI แล้ว รอรับเงิน" in the notice list, in the tax invoices tab and on the path card.

### S10. Drop the flags

- After S6 has been live for one release with no hand edits to the columns: `EmployeeGrants` reads the table only, then a migration drops the six columns.

## Build plan

Tracer bullet. Each slice: migration, repository and service, controller, `hrApi.js` and `mockApi.js`, the API digests, the screen, then one revised or new targeted test.

Run one slice at a time. Suggested command for each, in a fresh session on a worktree cut from `origin/develop`:

1. S1 is already being built. Finish, review, push.
2. `/develop docs/specs/0015-sales-support-workflow/index.md slice S2` (AC-4, AC-5, AC-6)
3. `/develop docs/specs/0015-sales-support-workflow/index.md slice S3` (AC-7)
4. `/develop docs/specs/0015-sales-support-workflow/index.md slice S4` (AC-8)
5. `/develop docs/specs/0015-sales-support-workflow/index.md slice S5` (AC-9)
6. `/develop docs/specs/0015-sales-support-workflow/index.md slice S6` (AC-10)
7. `/develop docs/specs/0015-sales-support-workflow/index.md slice S7` (AC-11)
8. `/develop docs/specs/0015-sales-support-workflow/index.md slice S8` (AC-12)
9. `/develop docs/specs/0015-sales-support-workflow/index.md slice S9` (AC-13, AC-14)
10. `/develop docs/specs/0015-sales-support-workflow/index.md slice S10` (AC-9), one release after S6 is live

After each slice: `/check verify`, a code review at medium effort, then hand the SHA to the deployer with patch or minor and the migration note.

Slices S2 to S4 depend on S1. S6 and S10 depend on S5. S8 reads better after S5 but does not need it. S9 does not depend on S8.

## Consequences

- The warehouse gets its queue date and status first. The rights rebuild, which nobody sees, comes after something visible has shipped.
- For one release rights live in two places. Removing a grant must clear both, which S6 does.
- `void-invoice` and `replace-invoice-file` gain a required reason. The issuer screen changes with S2.
- The path card derives its states. If a job was moved by hand in the database, the card may show a step as waiting that is in fact done.

## Follow-up

- All points of the proposal are confirmed as of 2026-12-09: the six delivery statuses, sales picking the status with cancel kept to the warehouse planner, and the AI number recorded on the deposit notice.
- `docs/sales-workflow.md` lists fourteen stages and the enum has fifteen. Fix the document when S7 is built.
- Two spec files share the number 0002.
- Migration numbers are handed out by the deployer. S1 expects V267.

## Rationale

See [rationale.md](rationale.md).
