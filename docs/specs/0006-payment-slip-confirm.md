# 0006. Account confirms customer money only from an attached payment slip

**Date**: 2026-12-03
**Status**: Proposed

## Summary

After the customer pays, a sales user attaches the transfer slip and asks account to confirm the money. Account cannot record money on screen without a slip file, because the slip later goes into the Express accounting system with the documents used for the tax invoices. Account can send a wrong slip back, and a list shows money already recorded that still has no slip. This needs one new table, so one migration, and the backend and frontend must be released together.

## Context

Today only account can record money (`deposit-paid`, `final-payment`, `payments` under `/api/finance/deals/{id}`), and none of them takes a file. Sales has no way to tell account inside the portal that a customer paid. The only proof upload is on a delivery round, it is optional, and it records no money.

The sales manager's intended flow is: payment notice to the customer, customer pays, sales rep attaches the slip and asks account to confirm, account confirms only from that slip. It applies to every incoming payment, including deals with no deposit (0 percent, waived, credit, pay on or after delivery).

Sales reps work on a phone and are often in a hurry. Account needs to find waiting slips without being told outside the portal, and needs the file back to file it in Express.

## Requirements

**User stories**:
- As a sales user, I want to send the slip from my phone in a few taps so that account can confirm the money.
- As account, I want a queue of waiting slips so that I confirm from the evidence and can send bad ones back.
- As account, I want to download each deal's slips so that I can file them with the Express document set.

**Acceptance criteria**:
- **AC-1**: A user with role `sales` or `sales_manager` can send a slip (file, amount, transfer date) for any active deal, not only their own. Amount and date are prefilled and editable.
- **AC-2**: A sent slip appears in a waiting queue on account's home and on the finance deal page, and account is notified.
- **AC-3**: `deposit-paid`, `final-payment` and `payments` (kinds `DEPOSIT` and `BALANCE`) refuse a request that has no usable slip on that deal. This holds for deposit, balance, partial and credit payments, and for deals with no deposit.
- **AC-4**: Account can attach the file themselves (transfer slip, cheque photo, cash receipt) and confirm with it, with no sales request first.
- **AC-5**: Account can send a waiting slip back with a reason. The sender and the deal owner are notified, see the reason on the deal, and can send a new one. Old rows stay as history.
- **AC-6**: The sender can withdraw their own slip while it is waiting.
- **AC-7**: A slip can be used once. Two confirms of the same slip record money once.
- **AC-8**: If the money is already recorded (Express import, tax invoice, before release), account can link the slip to that receipt and no new money is recorded.
- **AC-9**: A "ยังไม่มีสลิป" list shows sales and account every receipt of recorded money with no slip, including receipts from before release, and the deal shows a badge. Nothing is blocked.
- **AC-10**: Account can view and download each slip from the finance deal page and the queue.
- **AC-11**: A slip file that has been sent cannot be deleted. `ceo`, `import`, `warehouse` and `hr` cannot send, confirm or return a slip.

- **AC-12**: With a required deposit, the remaining balance invoice cannot be created or issued until the deposit is confirmed. This rule already exists (`DocumentChainRules.remainingPrerequisiteReason`) and stays unchanged.

**Out of scope**: zip or bundle download, reading the amount from the image, any change to the Express receipt import, any block on delivery or closing.

## Options considered

### Option 1: Optional file on the existing confirm calls
Account uploads a file while confirming.

**Pros**: smallest change.
**Cons**: no sales request and no queue, so it does not give the intended flow.

### Option 2: A slip record with a status, consumed by the existing confirm calls
One table holds each sent slip. The three confirm calls take a `slipId`.

**Pros**: money rules stay where they are. One idea covers sales requests, account's own upload and old receipts.
**Cons**: a new table and a breaking change to three calls.

### Option 3: A general approval request system
**Pros**: reusable for other requests.
**Cons**: nothing else needs it today.

## Decision

**Chosen option**: Option 2.

A new `sales.payment_slip` table records what was sent, and the existing confirm calls require one of its rows.

## Rationale

The ledger, the payment stages and their gates already work, so the slip sits in front of them as required evidence. A separate table keeps the history of returns that an attachment type alone could not. Where the manager's flow said nothing, the owner chose the most flexible choice: account may attach files, one slip works with any of the three confirm calls, and nothing is blocked for missing old slips.

## Owner rulings (2026-12-03)

1. A slip is required, following the sales manager's flow. Where that flow says nothing, take the most flexible choice.
2. All incoming money is covered.
3. Sales sends slip, amount and date. Account can send it back with a reason.
4. Account may attach the file itself. The Express import keeps recording without one.
5. Any sales user may send, and sees code, customer, project and amount due for all open deals.
6. Slips are downloaded per deal.
7. Missing slips are listed, never blocking. The list includes Express and tax invoice money and leaves out `PRE_PORTAL`.

## Calls made

Later ruling the same day, passed on by the coordinating session: keep the sales manager's rules strictly, make everything else as flexible as possible, and do not ask further.

**Strict (the manager's rules)**:
- The sales rep attaches the slip and asks account to confirm. This is the normal path.
- Account confirms only from a slip, never from seeing the money in the bank. Screen copy says the file must be the payer's evidence (slip, cheque photo, cash receipt), not a bank balance screenshot. Software cannot check what a picture shows.
- Slips can be downloaded for Express.
- The remaining balance invoice comes only after the deposit is confirmed.

**Picks (reason in one line)**:
- Account may return a slip with a reason: a wrong slip gets fixed without losing history.
- Deposit, final, partial and credit money are all covered: one rule, no gaps.
- Account may attach a file itself: a deal does not stall when the rep is away, and removing this later is one permission change.
- Express import stays unchanged and shows as missing a slip: changing it is a separate, reversible step.
- Any sales user may send: whoever has the slip can send it.
- Sales may withdraw a waiting slip and account may link one to recorded money: mistakes are undone without double counting.
- One download per slip, no zip: a zip can be added without changing data.
- Missing slips are listed and never block: a block can be added later.

**Where flexible meets strict** (tell the owner at release): account's own upload and the Express import are the two ways money is recorded without a rep asking. The owner picked both directly. The Express import, and possibly a `PRE_PORTAL` deposit, can also unlock the remaining balance invoice without a slip.

## Feature design

**Data model** (`sales.payment_slip`):

| Column | Type | Notes |
|---|---|---|
| `slip_id` | bigserial PK | |
| `ticket_id` | bigint, required, FK ticket | |
| `attachment_id` | bigint, required, unique, FK attachment | one file per row |
| `amount` | numeric(14,2), required, > 0 | as read from the slip |
| `transfer_date` | date, required, not in the future (Bangkok) | |
| `note` | text | |
| `status` | text, required | `PENDING`, `CONFIRMED`, `RETURNED`, `WITHDRAWN` |
| `submitted_by`, `submitted_at` | required | |
| `decided_by`, `decided_at` | nullable | |
| `return_reason` | text | required when `RETURNED` |
| `receipt_id` | bigint, FK payment_receipt `ON DELETE SET NULL` | several slips may share one receipt |

Indexes: `(ticket_id)`, `(status)` where `PENDING`, `(receipt_id)`. No backfill.

**State transitions**: `PENDING` to `CONFIRMED` (account confirms or links), to `RETURNED` (account), to `WITHDRAWN` (sender). Nothing leaves the other three states, with one case: voiding a tax invoice deletes its receipt, and a slip that pointed at it goes back to `PENDING` in the same transaction.

**API surface**:

| Endpoint | Method | Key inputs | Auth | Key errors |
|---|---|---|---|---|
| `/api/payment-slips/open-deals` | GET | `q` | sales, sales_manager | 403 |
| `/api/payment-slips` | POST multipart | `ticketId`, `file`, `amount`, `transferDate`, `note` | sales, sales_manager, account (account scope) | 400 type or size or value, 409 deal not active |
| `/api/payment-slips` | GET | `status`, `ticketId` | sales side, account, ceo (read) | 403 |
| `/api/payment-slips/{id}/file` | GET | | same as list | 404 |
| `/api/payment-slips/{id}/return` | POST | `reason` | account | 409 not waiting |
| `/api/payment-slips/{id}/withdraw` | POST | | sender | 403, 409 |
| `/api/payment-slips/{id}/link` | POST | `receiptId` | account | 409 not waiting, or receipt on another deal |
| `/api/payment-slips/missing` | GET | | sales, sales_manager, account | 403 |
| `/api/finance/deals/{id}/deposit-paid`, `/final-payment`, `/payments` | POST | existing, plus `slipId` | account (unchanged) | 400 no slip, 409 slip not waiting or wrong deal |

Rules for the confirm calls:
- `FinanceDealService` (the only HTTP path to these three calls) checks the `slipId`, inside the same lock and transaction as the receipt insert. The slip becomes `CONFIRMED` and stores the new `receipt_id`.
- `recordExpressReceipt` and `recordTaxInvoiceReceipt` do not change. Their receipts show as missing a slip.
- `ADJUSTMENT` needs no slip, because it takes money out.
- `final-payment` with nothing outstanding records no money, so it needs no slip.
- `final-payment` refuses a slip whose amount is more than 1 baht under the outstanding amount. Account records it as a partial payment on `/payments` instead.
- The receipt date is the slip's `transfer_date` (noon Bangkok) unless account types another. Today `deposit-paid` and `final-payment` use "now".
- The existing stage gates, overpayment rule and Express duplicate warning stay as they are.

**Value sourcing**:

| Action | Value | Source |
|---|---|---|
| Send form | prefilled amount | the open deposit notice total while a deposit is awaited, else deal payable minus paid |
| Send form | prefilled date | today in Bangkok |
| Open deals list | deal code, customer, project, amount due | ticket, and the same amount as above |
| Queue | sender, sent time, amount, date | `payment_slip` joined to employee |
| Confirm | recorded amount | `deposit-paid`: `receivedAmount`, prefilled from the slip. `payments`: `amount`, prefilled from the slip. `final-payment`: outstanding |
| Return | reason shown to sales | `return_reason` |
| Missing list | receipts | `payment_receipt` of kind `DEPOSIT` or `BALANCE`, source not `PRE_PORTAL`, on a deal not lost or cancelled, with no `CONFIRMED` slip |
| Link | receipt choices | the deal's receipts |

**Screens** (Thai copy, say งาน, reuse `components/common`, including `FileUploadField`):
- Sales deal page, payment section: one primary button **ขอยืนยันรับเงิน**. A sheet with file (camera or gallery), amount, date, send. Below it, each slip with its state, and the return reason with a **ส่งใหม่** button.
- Sales page for slips: search any open deal and send, plus own returned slips and the missing list. This is how a user reaches a deal that is not theirs, without opening that deal.
- Sales today list: returned slips of own deals.
- Account home and finance work groups: **สลิปรอยืนยัน** group, oldest first.
- Finance deal page: slips block beside the other documents with view and download, **ส่งกลับ**, **ผูกกับรายการรับเงิน**, and **แนบสลิป**. The three money modals show a slip picker (with upload) and cannot submit without one. Warn when another waiting slip on the deal has the same amount and date.

**Key invariants**:
- One slip produces or links to at most one receipt. The status check and update run under the ticket lock.
- No `DEPOSIT` or `BALANCE` receipt of source `MANUAL` is created after release without a `CONFIRMED` slip.
- A file referenced by `payment_slip` is never deleted, including through `DELETE /attachments/{id}`.

**Security model**:
- Slip files are stored with the existing attachment storage, `attach_type = PAYMENT_SLIP`. JPG, PNG or PDF, under the existing 10 MB limit.
- Any `sales` or `sales_manager` user may send for any deal. This does **not** widen deal access: the open deals list returns only code, customer, project and amount due.
- A sales user reads the files of slips they sent, plus all slips on deals they may already view. `ceo` reads only.
- Account scope (`isInAccountScope`) must include a deal with a waiting slip, so a deal with no deposit cannot get stuck unseen.
- Audit log: send, return, withdraw, link, confirm.
- Slips show bank details. Never put a real one in the repo, a fixture or a screenshot.

**Notifications** (existing `NotificationService`): sent goes to role `account`; returned goes to the sender and the deal owner. Confirm keeps today's money notices.

**Critical test scenarios**:
- Sales sends, account confirms the deposit, one receipt linked, verifies **AC-1, AC-2, AC-3, AC-7**
- Each confirm call without `slipId`, with another deal's slip, and with a used slip is refused, verifies **AC-3, AC-7**
- A 0 percent deposit deal gets a slip and account can see and confirm it, verifies **AC-2, AC-3**
- Return, resend, withdraw, verifies **AC-5, AC-6**
- Link a slip to an Express receipt: paid total unchanged, leaves the missing list, verifies **AC-8, AC-9**
- Non owner sales can send but cannot open the deal; `ceo` and `import` are refused; sent file cannot be deleted, verifies **AC-1, AC-11**

## Build plan

1. Migration for `sales.payment_slip`. Take the next number after the highest on `origin/develop` (`V258` on 2026-12-03). satisfies **AC-7**
2. Thin thread: send endpoint, deal page button, account queue, `slipId` on `payments`, view file. satisfies **AC-1, AC-2, AC-3, AC-7, AC-10**
3. `slipId` on `deposit-paid` and `final-payment`, account's own upload in the three modals, account scope rule, delete guard. satisfies **AC-3, AC-4, AC-11**
4. Return, withdraw, notices, today list. satisfies **AC-5, AC-6**
5. Sales slips page with open deals search. satisfies **AC-1**
6. Link to existing receipt, missing list and badge, tax invoice void rule. satisfies **AC-8, AC-9**
7. `hrApi.js`, `mockApi.js`, `docs/api/` digests, update existing payment tests to send a slip. satisfies **AC-3**
8. Prove every acceptance criterion in the running app with made up data, including a test for the existing remaining invoice gate, then build the how to PDF in the usual patch mail style. Draft only, nothing is sent. satisfies **AC-1** to **AC-12**

Size: **L**. One new table, about eight new endpoints, three changed ones, a new page and changes on three existing screens. Many existing payment tests need a slip.

## Consequences

**Positive**: every new manual receipt has its evidence; sales and account stop passing slips outside the portal.

**Negative**: account cannot record money without a file, even when they are sure. Every sales user sees customer names and amounts due for all open deals. The missing list starts long.

**Neutral**: the three confirm calls change in a breaking way. Vercel deploys the frontend from `main` before the server image is switched, so the release needs both together and the new frontend must not be live against the old backend for long.

## Migration plan

**Strategy**: one release, no data change.
**Phases**: 1. Migration and backend image. 2. Frontend, same release window.
**Rollback**: deploy the previous image and frontend. The extra table is harmless.
**Risks**: account blocked from recording money if the upload fails. Rollback is the way out.

## Follow-up

- [ ] Later, if account asks: one zip of slips per period.
- [ ] No scope row links this spec yet. Add one with `/scope` if you want it tracked.
