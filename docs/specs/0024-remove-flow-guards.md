# 0024. Remove the order of work guards from the sales flow

**Date**: 2026-12-14
**Status**: In Progress

## Summary

Today many steps in the sales flow refuse to run until another step has happened (no deposit, so no import request; not fully delivered, so no close). The owner ruled on 2026-12-14 that all of these go, because the company works in too many orders for the portal to police. After this change every role can always do its own step, the stage and statuses only record what people say happened, and a deal that is marked fully paid counts for sales commission. Rules that protect the data itself (quantities, duplicates, issued documents, permissions, locked deals) stay.

## Owner ruling (Ploy, 2026-12-14)

"Remove the guard for everything. There is no need for a guard like no deposit so cannot deliver, because this company is too flexible. Make each role able to complete their job. If a deal is already marked as fully paid then it goes into the sales commission."

This replaces the stage gate rulings of 2026-10-05 and the final payment stage ruling of 2026-11-07. The decision is not reopened here. This spec only designs how to do it safely.

**Principle**: no step waits for another step. Each role can always do its own step. The stage and the statuses record what people say happened. They no longer block anything.

## Context

> ⚠️ Premise note: three things in the brief do not match the code on `origin/develop` (`08a675466`), so the design below follows the code. (1) There is no `close` method. Closing is two steps, `confirmCloseReady` (account) and `verifyClose` (CEO), and both call `requireClosePrerequisites`. (2) The delivery request check near line 1841 is not a stage test. It asks "is the deal active and does it have lines". Lines only exist after the order is confirmed, so the real need is "the deal has lines", which is a data need. (3) There are more guards of the same kind than the nine listed, about twenty more. They are sorted below into remove, keep, and ask Ploy.

The sales flow grew one guard at a time. Each one was right on the day it was written: import should not order before a deposit, the warehouse should not ship before a deposit, account should not confirm a deposit without a notice, nobody should close an unpaid deal. Together they assume every deal walks the same path in the same order.

Real deals do not. An audit on 2026-12-14 found that about 8 percent of production deals sit in states the guards forbid. Almost all of them got there through approved data moves, because the screens refused and the work had to go on. Two features exist only to get around the guards (the deposit waiver request, spec 0008, and the stage correction request, spec 0009). Each new exception costs a ruling, a build and a release.

The cost of doing nothing is that staff keep working outside the portal and the portal data keeps drifting from reality. The weekly report, the cash board and commission all read that data.

Two forces pull the other way and shape the design. First, some rules are not about order at all. They keep the data true: you cannot deliver more than was ordered, an issued document cannot be edited, the backend decides who may act. Those stay. Second, once the stage proves nothing, every number that reads the stage as proof (commission, the account to do list, the cash board buckets, "won" in analytics) has to be looked at one by one.

The repository is public. This spec holds no deal numbers, customer names or amounts.

## Requirements

**User stories**:
- As an import officer, I want to raise an import request whether or not a deposit is in, so that goods are ordered on time.
- As a warehouse person, I want to record a delivery from stock whether or not a deposit is in, so that the record matches what left the building.
- As an accountant, I want to record a deposit, a final payment or a commission invoice at any point, so that the books follow the money and not the stage.
- As a sales rep, I want to move my deal to any stage I own, forward or back, so that the board shows where the job really is.
- As the CEO, I want to close a deal when I decide it is finished, with a clear warning about what is still open.
- As a sales rep, I want my commission to become claimable when the deal is fully paid, without waiting for the stage.

**Acceptance criteria**:
- **AC-1**: An import request can be drafted and issued on an active deal with no deposit notice, no deposit and no waiver. No 409 that names the deposit. *Narrowed by [0034](0034-import-request-waits-for-deposit.md) (request 143): on a deal whose policy is `REQUIRED` the import request waits for the confirmed deposit or the CEO's approval. AC-1 still holds for every other deal.*
- **AC-2**: A delivery from stock can be recorded on an active deal with no deposit. The quantity limits still refuse too much (ordered quantity, declared stock).
- **AC-3**: Account can confirm a deposit with no deposit notice issued, by typing the amount received. The payment status becomes `DEPOSIT_PAID` and the receipt is stored. A second deposit confirmation on the same deal is refused (later money is recorded as a payment).
- **AC-4**: A deposit notice can be drafted and issued on any confirmed order: on a deal whose deposit policy is `NOT_REQUIRED`, `WAIVED` or `CREDIT_CUSTOMER`, on a quotation that says 0 percent, and after money has already come in. A notice of 0 baht is still refused. The deposit policy is not changed by issuing.
- **AC-5**: Import request drafts, the needed by date, a stock declaration, the procurement source and a delivery request no longer test the stage. On a deal whose order is not confirmed yet, the step confirms the order itself when the deal has exactly one approved direct quotation. Otherwise it answers with one clear message that asks the rep to confirm the order on the deal page. A deal that is already confirmed, or already has lines, is never confirmed again.
- **AC-6**: The old deal level marks (IR sent, shipping, goods received) can be set in any order. A mark never moves the fulfilment status backward. A delivery from the warehouse can be recorded before the goods are marked as received. It is still capped by the ordered quantity.
- **AC-7**: Account can confirm the final payment at any stage, as long as the order is confirmed and the deal is not already fully paid.
- **AC-8**: Each role can move a deal to any stage it owns, forward or back, with no check of payment, delivery, quotations or documents. Sales owns 12 stages, account owns `DEPOSIT_RECEIVED` and `CLOSED_PAID`, import owns `PROCUREMENT`. The CEO may move to any. A backward move and a jump still need a written reason.
- **AC-9**: The automatic stage moves still run after each event. They never refuse an action and never move a stage backward.
- **AC-10**: Account can confirm close ready, and the CEO can close, on any active deal with a confirmed order (ticket status `quotation_issued` or `document_issued`). The close dialog lists what is still open (money owed, undelivered lines, no tax invoice, no account confirmation) as a warning. It does not block.
- **AC-11**: A commission can be created for a deal when `payment_status = 'FULLY_PAID'` or `sales_stage = 'CLOSED_PAID'`. Still one live commission per deal.
- **AC-12**: The account to do list, the finance deal page and the commission page offer "record the invoice and commission" under the same rule as AC-11, including for a fully paid deal that sits at an early stage.
- **AC-13**: Every kept guard in the "Kept guards" list still refuses as before.
- **AC-14**: Money can be recorded on a deal whose order is not confirmed yet, with no new refusal. When the order is confirmed later, the payment status catches up with the receipts already on file (up to `FULLY_PAID`). It does not stay stuck.
- **AC-15**: No screen hides or disables a button because of a removed guard. Hints that say what usually comes next may stay as plain text.
- **AC-16**: `docs/sales-workflow.md` describes the new rules, and the mock API behaves like the backend for every removed guard.

## Options considered

### Option 1: Delete the guards, keep the automatic stage moves as helpers

Remove each refusal from the code. Leave `autoAdvanceStage` and its callers exactly as they are: forward only, never throwing. One commit per guard family, so one `git revert` brings one family back.

**Pros**:
- Smallest change to the automatic moves: none. The boards and reports keep getting stage updates with no extra work from staff.
- Each guard family can come back on its own.
- No dead code left behind.

**Cons**:
- A rollback needs a backend image and a release, not a setting.
- A helper can push a stage forward again after someone moved it back by hand (the next payment or delivery event does it).

### Option 2: Delete the guards and drop the automatic stage moves too

The stage becomes purely hand set.

**Pros**:
- The stage has one meaning: what a person said.

**Cons**:
- Reps must move every stage by hand, on a phone, in a hurry. That works against the goal of the sales screens.
- The cash board buckets, the weekly report estimates and the pipeline all read the stage. They would go stale within days.
- Hardest to roll back: about twenty call sites and their tests would have to be restored.

### Option 3: Keep the guards in the code behind one switch

A setting such as `app.sales.flow-guards` turns every guard on or off at run time.

**Pros**:
- Rollback is a setting and a restart. No image.

**Cons**:
- About forty guard sites stay in the code forever, each with two behaviours to test.
- The mock API and the frontend would need the same switch, or they drift.
- The ruling is permanent. A switch invites turning single guards back on without a ruling.

## Decision

**Chosen option**: Option 1: Delete the guards, keep the automatic stage moves as helpers.

Every order of work refusal listed below is deleted, the automatic stage moves stay untouched, and commission eligibility becomes "fully paid or `CLOSED_PAID`".

## Rationale

The ruling is permanent, so code that exists only to be switched off is cost with no return (Option 3). The automatic moves are the one part that already matches the new principle: they never refuse and never go backward. Keeping them changes no number on the day of release and needs no retraining, and it is also the option that is easiest to roll back, because nothing about them changes (the answer to the first design question). Dropping them (Option 2) would hand more taps to reps and make the stage based screens wrong sooner.

Rollback by `git revert` of one commit per guard family is slower than a switch, but each family is small, and a restored guard only checks at the moment of an action. It rewrites no data, so bringing one back is safe at any time.

## Feature design

Paths are under `backend/src/main/java/th/co/glr/hr/`. `TS` means `ticket/TicketService.java`. Line numbers are from `origin/develop` at `08a675466` and will drift. The quoted message is the anchor.

### Removed guards (checklist)

**Slice 1, deposit**
- [x] **R1** `TS.requireImportRequestIssuable` (TS:1461 to 1483), "ออกใบขอซื้อ (IR) ได้เฉพาะเมื่อรับชำระมัดจำแล้ว…". Delete the method and its two callers (`ImportRequestService` 347 and 658).
- [x] **R2** `TS.recordDeliveryInternal` (TS:2234), "ส่งสินค้าจากสต็อกได้หลังรับชำระมัดจำแล้ว…". Also take `depositSettled` out of everything that limits a delivery: `availableToDeliver` (2908), `canCompleteWholeDelivery` (3163), `goodsCanLeave` (5203, 5207) and the soft text in `deliveryBlockedReason` (5221). Otherwise the quantity cap refuses what the guard used to refuse.
- [x] **R22** `TS.recordDeliveryInternal` (TS:2273), "ต้องรับสินค้าเข้าโกดังก่อนส่งจากคลังสินค้า", with `warehouseDeliveryAvailable` (2849). Delete `warehouseAllowance` (2862 to 2882) with its cap by received lots and its deposit term: the allowance for a line is its deliverable quantity (ordered minus delivered, within the round cover). Its callers follow: the record check (2923), `warehouseRemaining` (3102, served to the delivery dialog), `warehouseHasRoom` (3129), `goodsCanLeave`, `availableToDeliver`. The "held back" rule for unlinked import goods inside it goes too. Unlinked goods still block completing the delivery and the close (2283, 925). Built in slice 1 with R2, because both edit the same caps.
- [x] **R3** `TS.confirmDepositPaid` (TS:1312), "ต้องออกใบแจ้งรับมัดจำก่อน…". That check was also the only thing stopping a second confirmation from writing a second deposit receipt, so replace it, do not just delete it: refuse with 409 "ยืนยันรับมัดจำไปแล้ว" when `payment_status` is already `DEPOSIT_PAID` or later. With no issued notice, `receivedAmount` becomes required (today TS:1331 refuses it when there is no notice).
- [x] **R4** `DepositNoticeService`: the policy refusal in `createDraftInternal` (173), the 0 percent refusal (187, 292, helper 239), the same refusal in `OrderConfirmationService` (398), the 0 percent `blocked` text on `ApprovedQuotationDto` (`DeliveryRequestRepository` 852), and both halves of the payment test in `issue` (582 to 587). New rule for `issue`: the order is confirmed (`payment_status` is not null) and the ticket status is `quotation_issued`. The payment track only advances to `DEPOSIT_NOTICE_ISSUED` when the deal is at `CUSTOMER_CONFIRMED` on a `REQUIRED` policy. In every other case the notice is issued as a document and the payment status stays where it is.
- [x] **R5** `TS.goodsWithoutOrderAllowed` (TS:4509): drop the deposit test and the stage window. Keep "the order is confirmed" (`payment_status` is not null, so the deal has lines), "no fulfilment status yet" and "no live import request or purchase order".

**Slice 2, confirmed order**
- [x] **R6** `ImportRequestService.createDrafts` (335), "สร้างใบขอซื้อได้หลังจากยืนยันคำสั่งซื้อแล้ว (ORDER_RECEIVED) เท่านั้น", and `setRequiredByNote` (1534). Delete `ImportRequestQueryRepository.stageAtLeastOrderReceived`.
- [x] **R7** `ImportRequestService.createDrafts` (340), "กด "จัดซื้อสินค้า" เพื่อเลือกที่มาสินค้าก่อน…". The existing `recordProcurementSourceImplied` call already records the choice, so raising the import request is the choice.
- [x] **R8** `TS.reserveStock` (1783) and `TS.decideProcurementSource` (1845), both through `stockCoverageStageReached` (5186). Delete the helper. Its two other readers, `decisionStageOpen` (1900) and the `RESERVE_STOCK` action (4977), offer the action on any active deal. The automatic confirm below supplies the lines.
- [x] **R9** `ProcurementService` (84): a factory purchase order needs the stage to be exactly `PROCUREMENT`. Delete the stage test.
- [x] **R10** `DeliveryRequestRepository.PRICING_ORDER` (805): "an order exists" is read from the stage. Read it from `payment_status IS NOT NULL`.
- [x] **R11** `DeliveryRequestService.send` (1824) and `startBlockedReason` (2036): the automatic confirm for old deals becomes the rule for every deal (see "Order not confirmed yet").

**Slice 3, import marks and final payment**
- [ ] **R12** `TS.markIrSent` (1608), `markShipping` (1635), `markGoodsReceived` (1659): drop "the previous mark must be set". A mark writes only when it is ahead of the current status by `FulfilmentStatus.importRank`. On a deal that is from stock, partly delivered or further, it changes nothing and returns the deal as it is.
- [ ] **R13** `TS.canConfirmFinalPaymentNow` (3202) and its use in `confirmFinalPayment` (2412) and in the actions list (4961). New rule: `payment_status` is not null and not `FULLY_PAID`.

**Slice 4, hand stage moves**
- [ ] **R14** `TS.stageFactRefusal` (3454) and `requireStageFactsHold` (3440): delete both. That covers the four operational facts (`ORDER_RECEIVED`, `DEPOSIT_RECEIVED`, `DELIVERED`, `CLOSED_PAID`) and the three quote stage facts (a quotation to that party). Remove the two calls in `PipelineImportService` (97, 496) and the `PipelineStagesFacts` test helper.
- [ ] **R15** `TS.requireStageMoveAllowed` (3322), "ย้อนสถานะกลับก่อนขั้นรับคำสั่งซื้อไม่ได้…".
- [ ] **R16** `TS.updateStageInternal` (3257), "ฝ่ายบัญชีเลื่อนขั้นได้เฉพาะไปข้างหน้า…", and the forward only list in `FinanceDealService` (367 to 376).
- [ ] **R23** `DealQuotationService.undoRefusal` (2373 to 2380): the undo of an order confirmation refuses unless the stage is `ORDER_RECEIVED` or `DELIVERY_SCHEDULING`. Drop the stage test. The fact tests beside it stay (a receipt or notice exists, procurement started, a stock decision exists, a round was forwarded).
- [ ] **R24** `TS.requireStageAdvanceReadiness` (3356): the "next follow up date plus one activity" rule is a sales habit. Apply it only when the target is a sales stage and the actor is not the CEO. Account and import moves to their own stages skip it.
- [ ] **R17** `DealStage.AUTO_ADVANCED` (172): make the set empty, so `isAutoAdvanced` is false for every stage. The flag is screen metadata that hides the one tap "move on" button. The `auto` field stays in the stage catalog response (always false), so no response shape changes.

**Slice 5, close**
- [ ] **R18** `TS.requireClosePrerequisites` (920): drop the payment and delivery halves of the test at 933 to 940, the money owed test (942) and the tax invoice test (946). Keep the unlinked goods test (925) and keep the ticket status half: only `quotation_issued` and `document_issued` can become `closed` in `TicketStatus.ALLOWED`, and any other status would fail with a server error. Refuse those with 409 "ปิดงานได้เฉพาะงานที่ยืนยันคำสั่งซื้อแล้ว".
- [ ] **R19** `TS.verifyClose` (1028), "ปิดงานไม่ได้: ต้องให้ฝ่ายบัญชียืนยันก่อน".
- [ ] **R20** Delete dead code found on the way: `deliveryGateComplete` (5280) once unused, `customerOrderVerified` (3503), `closedPaidFactsHold` (3521), `depositReceived` (3533), and the one argument `requireImportRequestIssuable` (1442). `maybeAdvanceClosedPaid` stays. It is a helper.

**Slice 6, commission**
- [ ] **R21** `CommissionService.resolveDealLinkage` (377 to 382): new rule in "Commission on fully paid".

### Kept guards

These are data integrity or permission, not order of work. They must keep refusing (AC-13).

- **Quantities**: delivery over the ordered quantity, over the round cover, over declared stock (TS:2257, 2265, 2269, 1801). Not delivered caps (2984).
- **Money**: zero or negative amounts, overpayment needs the flag and a reason (TS:2639), duplicate receipt reference (2655), the Express twin warning (2624), a deposit cut that leaves a fully paid deal short (1397), invoice total over the order value, duplicate invoice numbers, a 0 baht deposit notice (`DepositNoticeService` 590).
- **Issued documents**: not editable, only revised or cancelled under their own rules. One deposit notice per deal. One accepted quotation per deal. The tax invoice void blockers.
- **Concurrent change**: every stale version and lost race check ("changed by another user").
- **Permissions**: every role check, including which role owns which stage (`requireStageWriteAccess`).
- **Locked deals**: lost, cancelled, on hold, dormant and completed deals refuse changes.
- **Payment status never steps back from `FULLY_PAID`**. This is what makes "fully paid" safe as the commission trigger.
- **Stage move habits**: a reason for a backward move or a jump, the route for the deal's entry channel (`DealRoute`), and the "next follow up date plus one activity" rule for forward moves on sales stages (R24 narrows it to those). These are about the quality of the record, not about another step.
- **Ticket status machine**: a deal can only be closed from `quotation_issued` or `document_issued`, and a deposit notice needs `quotation_issued`. This is the legacy status column, not the stage.
- **One deposit confirmation per deal** (the replacement check in R3).
- **Undo of an order confirmation** keeps its fact tests (R23 removes only its stage test).
- **Pricing request chain**: its own status machine (import review, costing, CEO decision) is untouched. It is not part of the sales stage flow.
- **Unlinked import goods block the close** (TS:925). Goods that sit on no deal line are a data fault.
- **Per factory import steps** are forward only and may skip (already flexible). "Received" is set on the import round page.
- **Jintana's document rulings** stay strict. The ones that are order of work by nature (Q1 to Q3 in the decisions table) are not touched.

### Order not confirmed yet (answers AC-5)

"Confirmed order" has one meaning from now on: `payment_status IS NOT NULL`. The stage is never asked.

The steps in slice 2 work on deal lines, and lines are copied from the quotation when the order is confirmed. So a step on an unconfirmed deal confirms the order first.

**A new small helper, not a wider `PrePortal`.** `PrePortal.confirmIfNeeded` also sets the deposit policy to `NOT_REQUIRED` and restores the old stage, which is right only for deals from before the portal. It also does not look at `payment_status`, so on a deal confirmed another way it would confirm again and replace the deal lines. `PrePortal` is left exactly as it is. The new helper (`OrderAutoConfirm`, in the `deliveryrequest` package beside `PrePortal`, depending on `TicketRepository` and `DealQuotationService`) does this:

| State of the deal | What the helper does |
|---|---|
| `payment_status` is not null, or the deal already has lines | Nothing. |
| The deal is marked `pre_portal` | Nothing. The existing `PrePortal` calls keep handling these. |
| Exactly one direct quotation (`DEAL_DIRECT`) in status `APPROVED` | Confirms the order from it with the existing `DealQuotationService.confirmOrderAuthorizedByCaller`. The usual `CUSTOMER_CONFIRMED` event carries the acting user. |
| An accepted pricing request quotation and no confirmed order | 409 "ยืนยันคำสั่งซื้อที่หน้ารายละเอียดงานก่อน" (confirm the order on the deal page first). The pricing route has its own confirm with its own inputs. |
| No approved direct quotation, or more than one | 409 "ยืนยันคำสั่งซื้อที่หน้ารายละเอียดงานก่อน (เลือกใบเสนอราคาที่ลูกค้าสั่งซื้อ)". Nothing is written. |

The last two rows refuse because a fact is missing, not because of order of work: a deal can hold sample and add on quotations (there is no sample flag in the data), and the system must not guess which one is the order. A wrong automatic confirm cannot happen with exactly one quotation, so this design does not lean on the undo.

**Where it is called, and how.** Two rules from the existing code decide this. The confirm takes the advisory lock and then the deal row, so the helper must run before any row lock. And `TicketService` must not depend on the helper, because the helper reaches `TicketService` through `DealQuotationService` and Spring refuses the cycle.

| Step | Call site |
|---|---|
| Import request drafts | `ImportRequestService.createDrafts`, next to the existing `prePortal.ensureOrderConfirmed` call (327), before the row lock |
| Stock declaration, procurement source | `TicketController`, before it calls `TicketService.reserveStock` or `decideProcurementSource` |
| Delivery request send | `DeliveryRequestService.send`, see below |
| Deposit notice draft | `DepositNoticeService.createDraftInternal`, next to its existing call (158) |

It is **not** called from the money paths. Recording money on an unconfirmed deal works today and must keep working with no new refusal. The status catches up on confirmation (AC-14).

**Delivery request send (R11).** Today `send` treats every deal below `ORDER_RECEIVED` as an old deal from before the portal: it asks for the deposit already paid, marks the deal `pre_portal`, writes a deposit receipt and sets the stage. Once a rep can move a confirmed deal back below `ORDER_RECEIVED` by hand, that path would mark a live deal as old and write a deposit receipt that never happened. So re key the three stage tests (`send` at 1824, `unconfirmed` at 2453, `asksPreDeposit` at 2448) on the fact: `payment_status` is null and the deal has no promotion event. The old deal path itself is unchanged and still offered, because old deals are still being brought in.

**List visibility follows the same meaning.** Import and account only see deals from `ORDER_RECEIVED` on. Add `OR t.payment_status IS NOT NULL` to the import scope in `TicketRepository.appendRoleScope` (around 311) and to the stage part of `accountScopePredicate` (336), inside the clauses that already leave out lost and cancelled deals. Without this, a confirmed deal whose stage was moved back by hand disappears from their lists.

### Hand stage moves (answers AC-8)

| Who | May move a deal to | Direction |
|---|---|---|
| Deal owner or keyer, sales manager, holder of the manage all sales documents grant | the 12 sales stages (`SALES_TARGET_STAGES`, unchanged) | forward or back |
| Account | `DEPOSIT_RECEIVED`, `CLOSED_PAID` (unchanged), through the finance endpoint | forward or back |
| Import | `PROCUREMENT` (unchanged) | forward or back |
| CEO | any stage | forward or back |

The ownership sets do not change. What goes is every test of payment, delivery or order facts, the "not below `ORDER_RECEIVED`" floor, and "account only forward". The write is still only `sales_stage`, `stage_updated_at` and a `STAGE_CHANGED` event. A hand move never touches payment or fulfilment status.

### Automatic stage moves (answers AC-9)

No code change. `autoAdvanceStage` (TS:4050) already never throws and only moves forward, and every caller stays.

**The "fully paid but still at `ORDER_RECEIVED`" deals.** Traced on develop: a payment that covers everything moves the stage to `DEPOSIT_RECEIVED` and then to `CLOSED_PAID` only when the deal is also fully delivered (TS:2755 to 2756). That first move was added by the fix for feedback #93. Before that fix a single full payment left the stage at `ORDER_RECEIVED`, and nothing later revisits it. Two other paths give the same state today: a manual move back from `DEPOSIT_RECEIVED` to `ORDER_RECEIVED`, and reverting an approved stage correction after the money came in. So the payment path has no live bug. The deals are leftovers, and after this spec the state is legal: it no longer blocks commission (AC-11) and account can move the stage by hand (AC-8). No extra automatic move is added, because a helper that pushes a stage forward right after a person moved it back would fight the person.

One real gap is fixed (AC-14): money recorded before the order is confirmed leaves `payment_status` null (TS:2735 skips it), and nothing runs the check again when the order is confirmed later. Add one call to `reconcilePaymentStatus(ticketId, actor, true)` on a first confirmation, as the last step of each confirm entry point (`TS.confirmCustomer`, `confirmCustomerForPromotedQuotation`, and after the policy change in `PrePortal`). It must run after the deposit policy has settled, not inside `applyCustomerConfirmation`: an old deal with its deposit receipt on file would otherwise walk the `REQUIRED` path to `DEPOSIT_PAID` and then be switched to `NOT_REQUIRED`, a pair the payment track does not allow.

### Close (answers AC-10)

- `confirmCloseReady` (account): active deal, ticket status `quotation_issued` or `document_issued`, not already confirmed, no unlinked goods.
- `verifyClose` (CEO): active deal, the same ticket status, no unlinked goods. Account confirmation is no longer needed.
- A deal whose order was never confirmed cannot be closed. It is ended with lost or cancel, as today.
- The actions list (`canConfirmClose`, `canVerifyClose`, TS:5246 and 5263) offers both under those rules.
- The screen shows a warning list before the final tap, built from fields the deal summary already carries: `amountOutstanding`, `fulfillmentStatus`, `invoiceOnFile`, `closeConfirmedAt`. No new API field.

Closing sets the lifecycle to `COMPLETED`, and a completed deal is locked. That is why the warning matters: money cannot be recorded on a deal that was closed too early. See follow up F1.

### Commission on fully paid (answers AC-11 and AC-12)

One rule, written once as SQL next to `hasRecordedCommission` in `TicketRepository`:

```
commissionEligible(t) = (t.payment_status = 'FULLY_PAID' OR t.sales_stage = 'CLOSED_PAID')
```

| Place | Today | Becomes |
|---|---|---|
| `CommissionService.resolveDealLinkage` (377) | stage must be `CLOSED_PAID`, else 422 | `commissionEligible`, else 422 "งานนี้ยังรับชำระเงินไม่ครบ จึงยังยื่นค่าคอมมิชชั่นไม่ได้" |
| `DashboardRepository.ACCOUNT_HAS_TODO` (251) | `sales_stage = 'CLOSED_PAID' AND NOT recorded` | `commissionEligible AND NOT recorded` |
| `FinanceDealService` `RECORD_INVOICE` action (383) | `CLOSED_PAID` and not recorded | eligible and not recorded |
| `GET /api/tickets` | filter `salesStage=CLOSED_PAID` used by the commission page and the finance page | new optional query parameter `commissionEligible=true` |
| `TS` not delivered lock (2987, 3018) | locked after close confirm or `CLOSED_PAID` | also locked once a commission is recorded |

Unchanged on purpose: one live commission per deal (the existing check under the deal row lock), the frozen snapshot, and the payroll month (the month after the tax invoice date the accountant types). The accountant still uploads the tax invoice when creating the line. That is the act itself, not a wait on another step.

No double count is possible. Eligibility is checked only when the line is created, and the second line is refused. A fully paid deal cannot lose eligibility, because `FULLY_PAID` never steps back.

The `CLOSED_PAID` half is now a hand label. Account and the CEO can set it with no money behind it (R14), and that alone makes the commission claimable. The same people create the commission line, so this gives nobody a new power, but the stage is no longer evidence of payment. The payable mismatch flag on the commission line is the remaining check.

### Value sourcing

| Action | Value | Source |
|---|---|---|
| Confirm deposit | amount | with an issued notice: `receivedAmount` in the request, else the notice total (as today). With no notice: `receivedAmount`, required, 400 when missing. The 50 percent guess is removed |
| Issue a deposit notice on a no deposit deal | amount and percent | what the user enters in the notice editor, as today. Zero is refused |
| Issue a deposit notice on a no deposit deal | deposit policy and payment status afterwards | both unchanged. The notice is a document only. No new event kind, so no migration |
| Automatic order confirm | which quotation | the single direct quotation in status `APPROVED` (see the table above). The delivery request keeps its own chosen quotation for old deals |
| Automatic order confirm | who confirmed | the user doing the step |
| Final payment at any stage | amount | outstanding amount on the deal, as today |
| Commission eligibility | fully paid flag | `sales.ticket.payment_status` |
| Commission payroll month | month | first day of the invoice month plus one month, as today |
| Close warning list | what is open | `amountOutstanding`, `fulfillmentStatus`, `invoiceOnFile`, `closeConfirmedAt` on the deal summary |
| Old deal test in the delivery request | is this an old deal | `payment_status` is null and no promotion event on the deal |
| Hand stage move | reason | the note field in the request, required for a backward move or a jump, as today |

### State transitions

- `sales_stage`: any stage to any stage the actor owns. Helpers only move forward.
- `payment_status`: unchanged machine (`PaymentTrack`). It still only moves forward, with the existing step backs for a cancelled notice, a removed first receipt and an undone order confirmation. Never back from `FULLY_PAID`.
- `fulfillment_status`: the old deal level marks may be set in any order, forward only.

### API surface

No endpoint is added or removed, and no response field changes.

| Endpoint | Change | Key errors after the change |
|---|---|---|
| `GET /api/tickets` | new optional query parameter `commissionEligible` (boolean) | none |
| `POST /api/tickets/{id}/stage`, finance stage endpoint | fewer refusals | 403 role, 409 locked deal, 400 missing reason |
| Import request create and issue, stock declaration, procurement source, delivery request send | fewer refusals, may confirm the order | 409 "ยืนยันคำสั่งซื้อที่หน้ารายละเอียดงานก่อน" |
| Deposit confirm | `receivedAmount` required when no notice is issued | 400 missing amount, 409 already confirmed |
| Final payment, close confirm, close | fewer refusals | kept guards only, 409 ticket status on close |
| `POST /api/commissions/from-deal` | new eligibility | 422 not fully paid |

Digests in `docs/api/`: `api-surface.json` tracks operations and not query parameters, so it does not change. Regenerate `ui-reachable.json` only if its test fails. `response-fields.json` changes only if a screen stops reading `blockedReason` or `startBlockedReason` altogether, so keep reading them. `DealStage` is not in `status-catalog.json`.

### Security model

No permission changes. Every action keeps its role check and its deal scope check in the Java service. The only widening is which deals import and account can see (confirmed orders at any stage), which follows from what they may already act on. The automatic order confirm runs with the acting user's name in the event log, so the history shows who caused it.

### What the stage means on screens, and which numbers change

After this change the stage is a label that people and helpers set. It is not proof of money or delivery. Money questions read the payment status and receipts. Delivery questions read the fulfilment status.

| Screen or number | Reads | What changes |
|---|---|---|
| Commission eligibility | stage | **Changes.** Fully paid deals become claimable before they are delivered or closed. More deals reach commission earlier. |
| Account to do list, commission bucket | stage | **Changes.** Fully paid deals with no commission appear, including undelivered ones. |
| Money owed total (`financeOutstanding`) | to do list, payable minus paid | Nearly unchanged. The new entries are paid, so they add about zero. A fully paid deal whose receipts later fell below payable (credit note, voided invoice receipt) now shows its shortfall. |
| Overdue totals, payment reminders, weekly account digest | delivery date, receipts | Unchanged. No stage test. |
| Account and import deal lists | stage from `ORDER_RECEIVED` | **Changes.** Also every confirmed order at any stage. |
| Cash board (`salesboard/CashRepository.java` 94 to 99) | stage for two buckets | **No code change, meaning changes.** "Delivered, awaiting payment" and "deliveries scheduled" only hold deals whose stage is right. A deal at another stage still counts in the forecast total but in neither bucket, so the buckets can add up to less than the forecast. |
| Weekly report estimate (`WeeklyReportService` 220) | stage picks deposit, on delivery or balance | **No code change.** A wrong stage gives a wrong or missing estimate. The received amounts come from receipts and stay right. |
| Sales board | active and not `CLOSED_PAID` | **No code change.** A fully paid deal stays on the board until its stage becomes `CLOSED_PAID`. Account can now set that by hand. |
| Quiet deals (`QuietRule`) | early stage means selling | **No code change.** A paid deal left at an early stage can be flagged quiet. |
| Sales analytics (`salesanalytics/SalesErpRepository.java`, `dim_stage` in V223), dashboard forecast, manager "won" count | stage decides open, won, pipeline weight | **No code change.** "Won" and "open pipeline" follow the stage. The orders by month figure is already event based and stays right. |
| Job path steps on the deal page (`JobPathBuilder`) | stage ticks steps as done | The stage still ticks the steps before its floor, except the four deposit steps when the payment status says the deposit is not in (walk finding, 2026-12-15). Those need their own document. |

The stage based screens are left as they are in this spec. They stay right as long as stages are kept roughly true, and the helpers still do most of that. Moving them to facts is a separate piece of work (follow up F2).

### Frontend

Rule for every screen: locks go, hints stay. A hint is plain text about what usually comes next. It never disables a control.

Files with a client side copy of a removed guard (paths under `frontend/src/`):

| File | What to change | Guard |
|---|---|---|
| `features/tickets/dealMoneyStatus.js` | `depositReadyForIr`, `depositSettled` no longer gate anything. Delete what becomes unused | R1, R2 |
| `features/tickets/DealFulfilmentPanel.jsx` (457 to 469, 858 to 933) | import request button always enabled, remove `DEPOSIT_HINT` toast and the "choose source first" lock | R1, R7 |
| `features/tickets/delivery/RoundDocuments.jsx` (132) | import request row not blocked | R1 |
| `features/tickets/salesActions.js` (152, 472 to 495) | `importRequestAction` and `depositNoticeAction` without deposit tests | R1, R4 |
| `features/tickets/importActions.js` (39 to 43) | offer all three marks, stock delivery without deposit | R2, R12 |
| `features/tickets/accountActions.js` | `confirmDeposit` without the notice test (offered at `CUSTOMER_CONFIRMED` and `DEPOSIT_NOTICE_ISSUED`), the deposit dialog asks for the amount when there is no notice, final payment without `isPastProcurement`, commission bucket on the new rule. `closePrerequisitesMet` stays as the "suggest it now" test and feeds the warning list | R3, R13, R18, R21 |
| `features/finance/FinanceDealPage.jsx` (47 to 50, 566), `moneyMilestone.js` | stage picker shows both account stages in either direction | R16 |
| `features/tickets/DealStagePanel.jsx`, `stageMeta.js`, `NextStepCard.jsx`, `DealStageStepper.jsx`, `TicketDetailPage.jsx` (1257) | one tap advance follows the catalog `auto` flag, which is now false for every stage. Rewrite `AUTO_STAGE_HINT` texts as "usually updated when…" | R17 |
| `features/salesBoard/boardFormat.js`, `DealBoard.jsx` | `moveHint` wording | R17 |
| `data/dealStageCatalog.js` | `auto` false on every stage, to match `DealStage.AUTO_ADVANCED` | R17 |
| `features/pricingRequests/pricingRequestMeta.js` (303), `PricingRequestDetailPage.jsx` (4205), `features/quotations/quotationChain.js`, `QuotationDocumentChain.jsx`, `features/tickets/DealPaymentSection.jsx` (195 to 204) | deposit notice offered on no deposit deals and 0 percent quotations | R4 |
| Close dialogs in `TicketDetailPage.jsx` and `FinanceDealPage.jsx` | add the warning list | R18, R19 |
| `features/commissions/CommissionPage.jsx` (290, 358, 870), `features/finance/accountTickets.js` (26) | list and check with `commissionEligible`, new wording | R21 |

Server driven screens need no edit. They show whatever the backend allows: `UpdateStageModal.jsx`, `ProcurementSourceDialog.jsx`, `DeliveryRoundsPanel.jsx`, and every `hasAction(...)` check. Document chain texts (`documentChainText.js`) stay, because the remaining invoice rules stay (decision Q2).

### Mock API (`frontend/src/api/mockApi.js`)

The brief names `frontend/src/services/mockApi.js`. The file lives in `frontend/src/api/`. Mirror each removal:

| Mock function | Guard |
|---|---|
| `storedImportRequests.createDrafts` and `issue` (17772 to 17784, 17958) | R1, R6 |
| `mockDeliveryBlockedReason`, `recordDeliveryForTicket`, `deliveryAvailable` (5162, 5865, 5707) | R2 |
| `mockConfirmDepositPaid` (10560), `buildTicketActions` deposit rows (10716) | R3, R4 |
| `requireDepositNoticePath`, `mockZeroDepositRefusal` (5265, 23784) | R4 |
| `procurementDecisionOpen`, `decideProcurementSource`, `setRequiredByNote`, `mockRoundBlockedReason` (2558, 12892, 18232, 4829) | R6 to R11 |
| `markIrSent`, `markShipping`, `markGoodsReceived` (13396), `deliveryAvailable` warehouse branch | R12, R22 |
| `mockPastProcurement`, `mockConfirmFinalPayment` (10633) | R13 |
| `MOCK_FACT_GATED_STAGES`, `mockStageDecisions`, `mockUpdateStage`, `mockFinanceAvailableActions` (6540, 6785, 10668, 10859) | R14 to R16 |
| `requireClosePrerequisites`, `mockConfirmCloseReady`, `verifyClose` (5569, 10527, 13234) | R18, R19 |
| `commissions.create`, `createFromDeal` (15469, 15565), ticket list filter | R21 |

The mock keeps its own `autoAdvanceStage` and `maybeAdvanceClosedPaid` as they are.

### Tests

Revise or delete. Do not add a suite. Each slice revises its own tests in the same change. Two frontend tests read the Java source directly (`stageCatalog.test.js`, `boardMoveHints.test.js`) and go red the moment `DealStage.java` changes, so slice 4 changes Java, catalog and those tests together.

Backend (`backend/src/test/java/th/co/glr/hr/`):

| File | Action | Slice |
|---|---|---|
| `importrequest/ImportRequestPaymentGateIntegrationTest` | delete the 2 refusal cases, flip one to "allowed with no deposit", rename the class | 1 |
| `ticket/TicketServiceTest` | about 15 of 29 cases: close refusals, `updateStage_*`, final payment, waive then import request | 1, 3, 4, 5 |
| `ticket/PaymentTrackIntegrationTest`, `deposit/DepositNoticeServiceTest` | drop the "needs a notice" and "bypass refused" cases | 1 |
| `pricingstock/StockLineFulfilmentIntegrationTest` | the b3 and b4 cases bake in the deposit wait | 1 |
| `dealquotation/DeliveryRequestIntegrationTest`, `DealQuotationConfirmOrderIntegrationTest`, `importrequest/StoredImportRequestIntegrationTest` | the `requireImportRequestIssuable` refusals and fixtures | 1, 2 |
| `orderconfirmation/OrderConfirmationIntegrationTest`, `procurement/ProcurementServiceIntegrationTest`, `DerivedFulfilmentRollupIntegrationTest`, `ticket/StockDeclarationAuthzIntegrationTest` | stage floor cases. Add the "one approved quotation confirms itself" case to an existing class | 2 |
| `ticket/DeliveryAuthzIntegrationTest`, `DeliveryBackDateIntegrationTest` | drop the "goods not received" refusal, check the stock fixtures | 1 |
| `ticket/StageFactGateIntegrationTest` | delete the class. Move its one "quote stages still arrive automatically" check into `QuotationCreationStageAdvanceIntegrationTest` if it is not already there | 4 |
| `salesboard/pipelineimport/PipelineStagesFacts`, `PipelineImportIntegrationTest` | drop the fact refusal cases | 4 |
| `importrequest/ShipmentRoundIntegrationTest` | drop the "over received lots" refusals | 1 |
| `ticket/StageDecisionIntegrationTest` | keep role ownership cases, delete the "below `ORDER_RECEIVED` is refused" case | 4 |
| `ticket/DealStageTest`, `DealStageQuoteOwnerAndRouteIntegrationTest` | ownership sets unchanged, so mostly keep. Check after the edit | 4 |
| `finance/FinanceDealIntegrationTest`, `FinanceDealLockdownIntegrationTest`, `FinanceDealTestBase` | account may move back | 4 |
| `ticket/TicketStatusMachineIntegrationTest`, `importrequest/ShipmentRoundIntegrationTest` (1436) | close refusals. The unlinked goods case stays | 5 |
| `commission/CommissionDealLinkageIntegrationTest`, `CommissionServiceTest`, `CommissionAutoCreateIntegrationTest` | flip to "fully paid and not delivered is accepted", keep one "not fully paid is refused" | 6 |
| `dashboard/DashboardMoneyTotalsIntegrationTest` and the `money-cases.json` pin | add the fully paid case to the existing cases | 6 |
| `ticket/SalesRouteWalkIntegrationTest`, `dealquotation/QuotationCreationStageAdvanceIntegrationTest`, `DealQuotationUndoOrderConfirmationIntegrationTest` | depend on the automatic moves, which stay. Run, expect green | check only |

Frontend vitest (`frontend/src/`): `features/tickets/DealFulfilmentPanel.test.jsx`, `accountActions.test.js`, `importActions.test.js`, `salesActions.test.js`, `DealStagePanel.test.jsx`, `TicketDetailPage.test.jsx`, `stageCatalog.test.js`, `stageMeta.test.js`, `nextStep.test.js`, `dealSteps.test.js`, `workState.test.js`, `features/salesBoard/boardMoveHints.test.js` (in `stageCatalog.test.js` delete the block that parses `stageFactRefusal` and the minimum size checks on the auto set and the fact gates, since both become empty), `features/finance/FinanceDealPage.test.jsx`, `financeWorkGroups.test.js`, `features/dashboard/AccountOverview.test.jsx`, `features/commissions/CommissionPage.test.jsx`, `features/pricingRequests/pricingRequestMeta.test.js`, `features/quotations/quotationChain.test.js`. Delete `api/mockApi.finalPaymentStageGate.test.js` (it only tests R13).

Playwright (`frontend/e2e-real/`): `uat-sales-refusals.spec.js` (drop the fact gate case, keep role cases), `write-quote-stage-gates.spec.js` (drop the "hand move into stage 4 is refused" case and the auto hint check), `uat-sales-journeys.spec.js` and `write-commission-invoice-approval.spec.js` (run, expect green), `helpers/sales.js` (comments only).

**Critical test scenarios** (each lives in a revised existing test):
- Import request issued on a deal with no deposit, verifies **AC-1**
- Stock delivery with no deposit, and one line over the ordered quantity still refused, verifies **AC-2**, **AC-13**
- Deposit confirmed with no notice, verifies **AC-3**
- Stock declaration on an unconfirmed deal with one approved direct quotation confirms the order; with two it returns the message and writes nothing; on a confirmed deal the lines are untouched, verifies **AC-5**
- A second deposit confirmation is refused, verifies **AC-3**
- Warehouse delivery recorded before goods are marked received, verifies **AC-6**
- Rep moves a deal to a quote stage with no quotation to that party, verifies **AC-8**
- Account moves `CLOSED_PAID` back to `DEPOSIT_RECEIVED` with a reason; import is refused 403 on a sales stage, verifies **AC-8**, **AC-13**
- CEO closes a deal with money owed, verifies **AC-10**
- Commission created on a fully paid deal at `ORDER_RECEIVED`, second one refused, verifies **AC-11**
- Payment recorded before the order is confirmed, then confirmed, ends `FULLY_PAID`, verifies **AC-14**

## Build plan

Tracer Bullet: each slice goes through backend, mock API, screen and its revised tests, and is shown working in the real app before the next one starts. One commit per guard family inside a slice, named with its R number, so a single guard can be reverted.

1. **Slice 1, deposit guards and delivery caps.** R1 to R5 and R22 in Java, the mock rows and screens for R1 to R4, revised tests. Show: import request and stock delivery on a deal with no deposit, deposit confirmed with no notice, notice issued on a waived deal. Satisfies **AC-1**, **AC-2**, **AC-3**, **AC-4**, **AC-13**, **AC-15**, and the warehouse half of **AC-6**
2. **Slice 2, confirmed order guards.** The `OrderAutoConfirm` helper, R6 to R11, the two list scopes, the reconcile on confirmation, mock and screens. Show: import request from a deal that was never confirmed by hand, and a deal paid before confirmation ending fully paid. Satisfies **AC-5**, **AC-13**, **AC-14**
3. **Slice 3, import marks and final payment.** R12, R13, mock, `accountActions.js`. Show: final payment on a deal at `ORDER_RECEIVED`. Satisfies **AC-6**, **AC-7**
4. **Slice 4, hand stage moves.** R14 to R17, R23, R24, `dealStageCatalog.js`, stage screens, finance stage picker, the two tests that read Java. Show: rep moves back below `ORDER_RECEIVED`, account moves back, a payment event still advances the stage. Satisfies **AC-8**, **AC-9**, **AC-15**
5. **Slice 5, close.** R18 to R20, the warning list in both close dialogs, mock. Show: CEO closes a deal with money owed after reading the warning. Satisfies **AC-10**
6. **Slice 6, commission on fully paid.** R21, `commissionEligible` predicate and query parameter, to do list, finance page, commission page, mock, digests. Show: commission recorded for a fully paid, undelivered deal at an early stage. Satisfies **AC-11**, **AC-12**
7. **Close out.** Update `docs/sales-workflow.md` (stage table modes, auto stage rules, actions matrix, branching cases 5, 6, 9, 10, close semantics), mark specs 0008 and 0009 as "still works, no longer needed to get past a guard", final mock check against Java for every R item. Satisfies **AC-16**

No migration is expected. If the build finds a database constraint that ties the stage to the payment status, stop and bring it back to this spec.

For the deployer: backend changes in every slice, no migration, a minor version (staff must learn that the screens no longer stop them).

## Migration plan

**Strategy**: no data migration. Guards are deleted slice by slice.
**Phases**: the six slices above, in order. Each can be released alone.
**Rollback**: `git revert` the commit for that R number, rebuild the backend image, release. A restored guard only checks at the moment of an action and rewrites nothing, so it is safe to restore at any time. The matching mock and screen change is in the same commit and comes back with it. Fill the table below during the build.

| Guard | Commit | Released in |
|---|---|---|
| R1 | `3f94d5514` | |
| R5 | `f2eef5969` | |
| R2, R22 | `3f22a457b` (tests follow in `6941a9e71`) | |
| R3 | `1d03faab1` (review fixes in `838c1fdc7`) | |
| R4 | `c37f91a07` (money tab in `60b4a3a34`) | |
| Automatic order confirm (AC-5, AC-14) | `7bb7ae975` (catch up moved in `7ce1078b6`, line ids mapped in `92246c403`, panel refresh in `9e90fcb48`) | |
| R6, R7 | `6fe0039d3` (test fix `d695b8013`) | |
| R8 | `cd9ca2593` | |
| R9 | `aa338c9f1` | |
| R10 | `4facd7f62` | |
| R11 | `9855ab89d` | |
| List scopes | `20a602ad5` | |
| R12 … R24 | (filled at build) | (filled at release) |

**Risks**: after a guard is restored, deals that used the freedom sit in a state the guard forbids again and would be refused at that step. They would need the waiver or correction requests (0008, 0009), which is why those two features are not retired in this spec.

## Consequences

**Positive**:
- Every role can finish its own step on any active deal. No more data moves by hand to get around a refusal.
- The states found by the 2026-12-14 audit become legal. No data repair is needed.
- Commission follows the money, not the stage.
- About forty refusal sites and their mock copies are deleted.

**Negative / tradeoffs**:
- The portal no longer catches real mistakes of order: goods ordered for a customer who never pays, stock shipped with no deposit, a deal closed with money owed. The checks move to people.
- A deal closed too early is locked, and there is no reopen for a completed deal today (follow up F1).
- Goods can be recorded as delivered from the warehouse before they are recorded as arrived, so the delivery record can run ahead of the import record.
- A commission can be paid on a deal that is not delivered yet. If the deal later gets a credit note, the commission was already created (the existing clawback path is the remedy).
- Stage based screens (cash board buckets, weekly estimates, quiet list, analytics "won") become only as true as the stages people keep.
- Rollback of a guard needs a release.

**Neutral**:
- The automatic stage moves are untouched.
- Specs 0008 and 0009 keep working. They are no longer the only way past a wall.
- `payment_status IS NOT NULL` becomes the single meaning of "order confirmed" in new code.

## Decisions on the open questions (Ploy, 2026-12-14)

Ploy answered "go ahead with your recommendation" to all eight. They are settled as follows and are already written into the sections above.

| # | Question | Decision |
|---|---|---|
| Q1 | Tax invoice request flow: a delivery request is sent before its tax invoice, the file is attached before the invoice is confirmed, a truck round needs a request with a tax invoice, a delivery with no confirmed invoice needs a note | **Kept.** Jintana's document trail. Not touched |
| Q2 | Remaining invoice needs a confirmed order, a received deposit (ruling of 2026-12-11, #123) and a request already sent to the warehouse | **Kept.** Not touched |
| Q3 | Account must pick a pending payment slip before confirming money on the finance page | **Kept.** Not touched |
| Q4 | A hand move to a quote stage needs a quotation to that party | **Removed** (R14). Every stage a role owns is free |
| Q5 | A warehouse delivery needs the goods marked as received, and is capped by received lots | **Removed** (R22). The cap by ordered quantity stays |
| Q6 | The CEO can close a deal with things still open, after a warning. A closed deal cannot be reopened today | **Go ahead.** Reopen is follow up F1 |
| Q7 | A step that needs deal lines confirms the order from the one approved direct quotation, and otherwise asks the rep to confirm on the deal page | **As designed**, narrowed by the cross check (not called from money paths, separate from the old deal helper) |
| Q8 | A fully paid deal that is not delivered counts for commission | **As designed** |

## Cross check (2026-12-14)

An independent read on another model checked this spec against `origin/develop` at `08a675466`. About thirty file and line references matched. It found sixteen gaps, all applied above. The ones that changed the design: the automatic order confirm is a new helper and not a wider `PrePortal` (which would have reset deposit policies and could replace deal lines); it is never called from the money paths or from inside `TicketService`; the delivery request's old deal test moves off the stage; the close keeps the ticket status check; the deposit confirm keeps a one per deal check and needs a typed amount with no notice; issuing a notice no longer changes the deposit policy; and R22, R23 and R24 were widened or added. Not verified by anyone: how many production deals have lines but a null payment status, and whether the Playwright suite stays green.

## Follow-up

- [ ] **F1** Reopen a completed deal (CEO, with a reason), so an early close is not a dead end. Separate feature.
- [ ] **F2** Move the stage based money screens to facts: cash board buckets, weekly report estimate, quiet rule, analytics "won" and "open". Separate spec, only if the numbers drift in practice.
- [ ] **F3** Retire the stage correction request cases A, B, C and E (spec 0009) once hand moves have been live for a month. Case D (owner change) stays.
- [ ] **F4** The older `deposit-policy` endpoint and the legacy price chain refusals (`propose`, `generateQuotation`) are dead paths with status checks. Left alone here.
- [ ] **F6** Before slice 2 ships, count production deals that have lines and a null `payment_status` (read only). The helper skips them, so they keep working, but their payment status never starts. Decide then whether they need a one time fix.
- [x] **F5** Enrolled on the scope as feature 39 (Sales, slice 5).
