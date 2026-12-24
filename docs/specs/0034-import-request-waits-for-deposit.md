# 0034. Import request waits for the deposit, unless the CEO approves

**Date**: 2026-12-24
**Status**: In Progress

## Summary

On a งาน whose terms ask for a deposit, nobody can create an import request (IR) until accounting has confirmed the deposit. The only way around is an approval by the CEO for that one งาน, asked for with a reason and kept on the งาน. This brings back one guard that spec 0024 removed (its R1 and AC-1), for these งาน only. Everything else in spec 0024 stays as it is.

## Owner ruling (2026-12-24, request 143)

Asked to choose between "keep the ruling", "warn only" and "block, CEO can approve", the owner chose **block, CEO can approve**. The request came from the sales manager on 2026-12-17, three days after the guard was removed.

This replaces R1 and AC-1 of spec 0024 for the งาน named in "Which งาน are covered" below. It does not bring back any other guard.

## Context

Spec 0024 removed every "this step waits for that step" guard on 2026-12-14, because real work happens in too many orders. One of them was the deposit check on the IR. Its commit is `3f94d5514`.

An IR is different from the other steps in one way. It spends company money with a factory abroad. If the customer then never pays the deposit, the company holds goods nobody has paid for. The sales manager reported exactly this on a งาน where the rep created the IR two minutes after issuing the deposit notice, hours before accounting confirmed the money.

Read only numbers from production on 2026-12-24: since the guard was removed, 6 IRs were issued on งาน that ask for a deposit, and 2 of them were issued before any money was confirmed. Both are paid now. 19 active งาน ask for a deposit, have a confirmed order, no confirmed deposit and no IR yet. These are the งาน the rule will hold on the day it goes live.

The old guard had a hole that this spec does not bring back: it let the IR through as soon as the deposit **notice** was issued. A notice is only a request for money. The reported case passed that old test.

The repository is public. This spec holds no งาน numbers, names or amounts.

## Requirements

**User stories**:
- As the sales manager, I want the IR to wait for the confirmed deposit, so that the company does not order goods for a customer who has not paid.
- As a sales rep, I want to see why I cannot create the IR and to ask the CEO in one step, so that I am never stuck without a way forward.
- As the CEO, I want to approve or refuse one งาน with the reason in front of me, so that an exception is my decision and is on record.
- As accounting, I want my deposit confirmation to open the IR at once, with nothing more to do.

**Acceptance criteria**:
- **AC-1**: On a covered งาน with no confirmed deposit and no CEO approval, creating an IR answers 409 with a Thai message that names the deposit. Nothing is written: no IR, no factory, no order confirmation, no procurement source.
- **AC-2**: The same refusal holds for issuing a leftover draft IR whose factory has never had an issued IR on that งาน.
- **AC-3**: Once accounting has confirmed the deposit (see "What confirmed means"), the IR can be created with no further step.
- **AC-4**: A งาน that is not covered behaves exactly as today. AC-1 of spec 0024 still holds for it.
- **AC-5**: Anyone who may create the IR on that งาน, or a sales manager, can ask the CEO for approval with a reason. One open request per งาน. A request on a งาน that is not blocked is refused.
- **AC-6**: Only the CEO role can decide. The CEO names the request id they read (409 if it changed). A refusal needs a reason. Approval is refused when the งาน is no longer blocked.
- **AC-7**: After approval, the IR can be created on that งาน for any of its factories. The deposit policy, the deposit notice and the payment status are not changed by the approval. The customer still owes the deposit.
- **AC-8**: The CEO can approve a blocked งาน with no request from anyone, by typing a reason. The CEO is held by the rule like everyone else until that approval exists.
- **AC-9**: The approval belongs to one งาน. It does not pass to an add on order, to a split child, or from one of those to its parent. A deposit paid on the parent does not open the IR of the add on.
- **AC-10**: The requester can take back a request while it is still waiting. An approval cannot be taken back. Undoing the order confirmation cancels every request and approval on that งาน.
- **AC-11**: A new version of an IR that is already issued, the order email, the import steps and the lead time are not blocked.
- **AC-12**: The ask, the decision and the take back each write one line to the งาน history. The ask rings the CEO's bell. The decision rings the requester's bell and the งาน owner's bell.
- **AC-13**: The งาน detail tells the screen whether the IR is blocked and why, so no screen works the rule out by itself. The create IR button stays visible and shows the reason and the way forward when tapped.
- **AC-14**: IRs issued before this change are not touched, not flagged and not cancelled.
- **AC-15**: `docs/sales-workflow.md` and spec 0024 describe the new rule, and the mock API behaves like the backend.

## Options considered

### Option 1: Reuse the deposit waiver request (spec 0008)

The table `sales.deposit_waiver_request` and its ask and decide endpoints exist. It has never been used in production (0 rows). Treat an approved waiver as the way around the block.

**Pros**:
- No new table, no new screen.

**Cons**:
- A waiver means "this customer pays no deposit". It sets the deposit policy to `WAIVED`, moves the งาน toward delivery and tells accounting there will be no deposit notice. Here the customer still owes the deposit.
- A sales manager can approve a waiver. The ruling says the CEO.
- A waiver cannot be asked for once a deposit notice is issued. In the reported case the notice was issued one minute after the order.

### Option 2: A separate "order before deposit" approval (chosen)

A small new table with the same shape as the waiver request, its own three endpoints, and the CEO as the only approver. The deposit stays owed.

**Pros**:
- Says what really happened: the CEO allowed the order before the money, and the money is still expected.
- The CEO only rule and the "after the notice" case both work.
- Copies a pattern the code already has, so little is new.

**Cons**:
- One migration, three endpoints, one card on the งาน page.

### Option 3: No request step, the CEO creates the IR

The rule blocks everyone but the CEO. The rep phones the CEO, who creates the IR.

**Pros**:
- Smallest build.

**Cons**:
- The rep is stuck inside the portal, with no button to press. The CEO must do the rep's work (factories, lead times). Nothing records why.

## Decision

**Chosen option**: Option 2: a separate "order before deposit" approval.

The IR is blocked on covered งาน until the payment status says the deposit is in, or the CEO has approved that งาน.

## Rationale

The ruling has two halves, "block" and "CEO can approve". Option 1 fails the second half on three points that cannot be configured away. Option 3 meets the ruling on paper but leaves a rep on a phone with no next step, which is against the house rule "never stuck". Option 2 is the waiver flow with the three differences made explicit, so the build is mostly a copy with a narrower approver set.

The rule is kept tight on purpose. It is one predicate in one place, read by both write paths and by the งาน detail, so the screen can never disagree with the server.

## Feature design

### Which งาน are covered

A งาน is covered when its deposit policy is `REQUIRED`. An order that is not confirmed (payment status null) counts as "deposit not in": a new งาน starts as `REQUIRED`, so leaving it out would let an IR go out before the terms are even known. The create step confirms the order first where it can (see the last point below).

- The policy is set from the quotation when the order is confirmed: a quotation with a deposit above 0 percent gives `REQUIRED`, also at 100 percent. So "the terms ask for a deposit" and "policy is `REQUIRED`" are the same fact, and the rule reads the policy only.
- Not covered: `NOT_REQUIRED`, `WAIVED`, `CREDIT_CUSTOMER`. That includes every งาน from before the portal (they carry `NOT_REQUIRED`), 0 percent quotations and credit customers.
- **Ruled (Q1)**: the "reserve" deposit kind (`deposit_kind = RESERVE`, the wording "to confirm the reservation") is covered too. Such a งาน normally has no IR at all, so the rule costs nothing there, and leaving it out would open a path around the rule by picking the other wording. Production has one such quotation.
- An order that is not confirmed yet: the IR create step confirms it first (spec 0024, AC-5), which sets the policy, and then the rule is checked. If the rule refuses, the whole call rolls back, so the order is not left confirmed by a refused IR.

### What confirmed means

The deposit counts as confirmed when the payment status is `DEPOSIT_PAID`, `AWAITING_FINAL_PAYMENT` or `FULLY_PAID`.

- Only accounting or the CEO can move a งาน to these states, and since spec 0006 only from a slip.
- `CUSTOMER_CONFIRMED` and `DEPOSIT_NOTICE_ISSUED` do not count. A notice is not money. This is the difference from the old guard.
- **Ruled (Q2)**: a part payment counts. When accounting confirms a deposit for less than the notice total, the status still becomes `DEPOSIT_PAID` and the IR opens. Accounting is the one who decides that the deposit is in. The portal does not second guess the amount.

### What is blocked

| Path | Blocked |
|---|---|
| `ImportRequestService.createDrafts` (create and issue in one step) | yes |
| `ImportRequestService.issue` on a draft whose factory has no issued IR on that งาน yet | yes |
| `issue` on a draft that is a new version of an issued IR (version above 1) | no |
| Order email, import steps, lead time, delete of a draft, print | no |
| IR with no project (no งาน) | no, there is no customer deposit |
| Purchase orders, stock declaration, delivery, any stage move | no, spec 0024 stands |

The check sits right after the row lock and the reread of the งาน in `createDrafts`, before `recordProcurementSourceImplied` and before any factory is created. In `issue` it sits with the other refusals. Both call one method, `TicketService.requireDepositInForImportRequest(summary)`, the successor of the deleted `requireImportRequestIssuable`.

Message: `ออกใบขอซื้อ (IR) ได้เมื่อบัญชียืนยันรับมัดจำแล้ว หรือ CEO อนุมัติให้สั่งก่อนรับมัดจำ`.

### Data model

New table `sales.ir_before_deposit_request`, copied from `sales.deposit_waiver_request` (V260):

| Column | Type | Notes |
|---|---|---|
| `request_id` | BIGSERIAL PK | |
| `ticket_id` | BIGINT NOT NULL, FK `sales.ticket`, ON DELETE CASCADE | |
| `reason` | VARCHAR(2000) NOT NULL | |
| `status` | VARCHAR(10) NOT NULL, default `PENDING` | `PENDING`, `APPROVED`, `REJECTED`, `CANCELLED` |
| `requested_by` | BIGINT NOT NULL, FK `hr.employee` | |
| `requested_at` | TIMESTAMPTZ NOT NULL, default now | |
| `decided_by` | BIGINT, FK `hr.employee` | the CEO, or the person who took it back |
| `decided_at` | TIMESTAMPTZ | |
| `decision_note` | VARCHAR(2000) | |

Indexes: `ticket_id`; unique on `ticket_id` where status is `PENDING`; unique on `ticket_id` where status is `APPROVED`.

No change to `sales.ticket`, `sales.import_request` or the deposit policy.

**Migration number**: V301. V300 is pencilled in for request 138. Whichever of the two lands on `develop` first keeps its number; the other takes the next one.

### State transitions

`PENDING` to `APPROVED` (CEO), `PENDING` to `REJECTED` (CEO, reason), `PENDING` to `CANCELLED` (requester). A CEO approval with no request inserts a row that is `APPROVED` from the start. `APPROVED` to `CANCELLED` happens only when the order confirmation is undone. After `REJECTED` or `CANCELLED` a new request can be made.

### API surface

| Endpoint | Method | Key inputs | Key outputs | Auth | Key errors |
|---|---|---|---|---|---|
| `/api/tickets/{id}/ir-before-deposit` | GET | | `{ blocked, request }`: whether the IR is blocked now, and the latest request or null | anyone who can view the งาน | 403, 404 |
| `/api/tickets/{id}/ir-before-deposit` | POST | `reason` (req) | ticket detail | may create the IR on this งาน (owner rep, grant holder, CEO) or `sales_manager` with view access | 400 no reason, 409 not blocked, 409 one already waiting |
| `/api/tickets/{id}/ir-before-deposit/decision` | POST | `requestId` (null when the CEO approves with no request), `approve`, `note` | ticket detail | `ceo` only | 403, 400 refusal with no note or direct approval with no note, 409 request changed, 409 not blocked |
| `/api/tickets/{id}/ir-before-deposit/cancel` | POST | `requestId` | ticket detail | the requester | 403, 409 not waiting |

As built, `blocked` is served by the GET endpoint above and not by a new field on the ticket detail: the card needs the request anyway, and the ticket detail shape stays untouched. `availableActions` gains `REQUEST_IR_BEFORE_DEPOSIT`, `DECIDE_IR_BEFORE_DEPOSIT` and `CANCEL_IR_BEFORE_DEPOSIT`. When the CEO posts a request by the ask endpoint it is stored as a request like any other; the CEO's one step path is the decision endpoint with no `requestId`.

### Value sourcing

| Action | Value | Source |
|---|---|---|
| Gate | covered | `sales.ticket.deposit_policy = 'REQUIRED'` and `payment_status` not null |
| Gate | deposit confirmed | `sales.ticket.payment_status` in the three states above |
| Gate | approved | a row in `sales.ir_before_deposit_request` for this `ticket_id` with status `APPROVED` |
| Gate | first issue or new version | `sales.import_request.version` of the draft, and whether that factory has an `ISSUED` or `SUPERSEDED` row on the งาน |
| Ask | reason | request body, trimmed, required |
| Ask | requester | the session user |
| Decide | approver, time | the session user, server clock |
| Blocked card | deposit amount and notice number shown to the rep | the issued deposit notice already on the งาน detail, or the plain text "ยังไม่ได้ออกใบแจ้งรับมัดจำ" |
| Bell text | งาน label | `DealNoticeText.dealLabel`, as the waiver uses |
| CEO list | waiting requests | the bell, and the "รอฉันอนุมัติ" list if the CEO home already has one (see Q4) |

### Key invariants

- No IR row moves to `ISSUED` for the first time on a covered งาน unless the deposit is confirmed or an `APPROVED` row exists. Checked on the server on every path, under the งาน row lock.
- At most one `PENDING` and one `APPROVED` row per งาน (database indexes).
- The approval never changes money data.
- The screen reads `blocked` from the GET endpoint and `availableActions`. It holds no copy of the rule.

### Security model

- Create IR: unchanged (CEO, owner rep, holder of the all sales documents grant), plus the gate.
- Ask: the same people, plus a sales manager who can view the งาน.
- Decide: role `ceo` only. Not `sales_manager`, not `account`, not a grant holder.
- No role skips the gate. The CEO passes it by recording an approval.
- An add on or split child is its own งาน with its own policy, status and approval.

### Critical test scenarios

- Create is refused on a `REQUIRED` งาน at `DEPOSIT_NOTICE_ISSUED`, and nothing is written, verifies **AC-1**
- Create works after the deposit is confirmed, verifies **AC-3**
- Create works on a `NOT_REQUIRED` งาน with no money, verifies **AC-4**
- Rep asks, sales manager cannot decide, CEO approves, create works, policy and payment status unchanged, verifies **AC-5**, **AC-6**, **AC-7**
- CEO create is refused, CEO approves with a reason and no request, create works, verifies **AC-8**
- Approval on the parent does not open the add on, verifies **AC-9**
- A new version of an issued IR is issued on a blocked งาน, verifies **AC-11**

These revise `ImportRequestNoDepositIntegrationTest` (its "allowed with no deposit at all" case moves to a `NOT_REQUIRED` งาน, and the refusal cases join it). No new test class unless that file grows past reason.

## Build plan

Tracer bullet: the first slice is the rule end to end, the second is the way around it.

1. **Slice 1, the block.** `requireDepositInForImportRequest` in `TicketService`, called from `createDrafts` and `issue`. `blocked` on the GET endpoint. The same rule in `mockApi.js`. The create IR button shows the blocked card. Revise the integration test. Show: a rep is refused before the deposit and passes after accounting confirms. Satisfies **AC-1**, **AC-2**, **AC-3**, **AC-4**, **AC-11**, **AC-13**, **AC-14**
2. **Slice 2, the approval.** Migration V301, repository methods, the four endpoints, the three actions, bells, history lines, the cancel on undo of the order confirmation. The ask dialog and the CEO card on the งาน page, in `hrApi.js` and `mockApi.js`. Regenerate the digests in `docs/api/`. Show: rep asks, CEO approves on a phone, rep creates the IR. Satisfies **AC-5**, **AC-6**, **AC-7**, **AC-8**, **AC-9**, **AC-10**, **AC-12**
3. **Close out.** `docs/sales-workflow.md` (action table row for the IR, the flow chart, branching cases), a note on R1 and AC-1 in spec 0024 that points here, the stale Javadoc on `createDrafts`. Satisfies **AC-15**

Both slices ship in one release. Slice 1 alone would leave reps stuck.

## Consequences

**Positive**:
- Goods are not ordered abroad before the money, unless the CEO said so, and the reason is on the งาน.
- The rule also closes the old hole where a deposit notice alone opened the IR.

**Negative / tradeoffs**:
- One guard is back. On the day of release 19 active งาน (count of 2026-12-24) cannot get an IR until accounting confirms or the CEO approves. The release note must say so, and accounting should know that their confirmation now holds up ordering.
- A rep whose customer pays late waits for accounting or for the CEO.
- Minor release, with a migration and backend changes.

**Neutral**:
- The waiver request (spec 0008) stays as it is. A waived งาน is not covered, so a waiver is still a second, different way forward: "this customer pays no deposit", decided by the CEO only since this spec (Q5).

## Follow-up

The owner accepted every recommendation below on 2026-12-24 ("go with your recommendations"). They are built as recommended.

- [x] **Q1** Is the "reserve" deposit kind covered? Recommended: yes.
- [x] **Q2** Does a part payment of the deposit open the IR once accounting confirms it? Recommended: yes.
- [x] **Q3** Can the CEO take back an approval? Recommended: no. Once approved the IR may already be with the factory. A wrong IR is cancelled the normal way.
- [x] **Q4** Does the CEO get a mail, or only the bell? Recommended: bell only, as the waiver request does today.
- [x] **Q5** Two existing paths lead to a งาน that is not covered, without the CEO. Both must be settled or the rule has a hole.
  - `POST /api/tickets/{id}/deposit-policy` (`TicketService`, `canSetDepositPolicy`): the owner rep or a sales manager can set the policy to `WAIVED` or `NOT_REQUIRED` with a reason and no approval, until a deposit notice is issued. No screen calls it, but the API answers. Recommended, and counted as part of slice 1 unless the owner says otherwise: CEO only.
  - The deposit waiver request (spec 0008): a sales manager can approve it. It also gives up the deposit, so it is a different decision, but it does open the IR. Recommended: CEO only as well (one line, `WAIVER_APPROVERS`), and the hint text in `DealWaiverCard.jsx` follows.
- [x] **Q6** The 19 งาน that will be held on release day: leave them to the rule (recommended), or approve them all at once before release.
- [ ] The 2 IRs already issued before the money: left alone, both are paid.
- [x] **As built, what the page shows.** The rule is strict (any `REQUIRED` deal with no confirmed deposit is refused). The card, the ask and the approval are narrower: the deal is active, and either the order is confirmed, or an approved quotation asks for a deposit, or the deal has lines and no approved quotation. A new lead and a closed deal show nothing.
- [x] **As built, a request left waiting when the deposit comes in** stays `PENDING` and hidden. It shows again only if that receipt is voided.
- [ ] **Open, needs the owner (found in review).** A rep can mark a job as "from before the portal" with a deposit of 0 (when creating it as already ordered, or on its first delivery request). That sets the policy to `NOT_REQUIRED` with no approval, so the rule does not hold that job. Accounting and the sales manager get a bell when it happens. Options: such a marking with a 0 deposit needs the CEO, or the rule also holds a pre portal job with no deposit on file. Not changed in this build.
