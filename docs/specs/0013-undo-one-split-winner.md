# 0013 Undo one split winner (ยกเลิกผลของรายนี้)

**Date**: 2026-12-04
**Status**: In Progress (Ploy asked for it on 2026-12-04, after feedback #90)
**Builds on**: [0005 Undo a bid result](0005-undo-bid-outcome.md)

## Summary

0005 takes back a whole bid result at once. When one result names two or more winners, a rep who picked one wrong winner must undo every winner of that result and record the right ones again. This adds one narrow action, **ยกเลิกผลของรายนี้**, on a split winner's child deal. It cancels that child deal, sends its quotations back to the contractor on the main deal, and puts the contractor back to the status it had before. The rest of the result stays as it is.

## Context

- Jintana's #90 asks to take back one wrongly picked quotation ("เพราะเลือกผิดใบ"), the way the old per quotation undo did.
- On prod (checked 2026-12-04, read only) each of the 8 bid results so far names exactly one winner. A winner added later is its own result. So "undo the latest result" already removes one winner at a time, newest first, and Jintana did exactly that on DL-2026-0394 on 2026-12-04. This spec covers the case prod has not hit yet: one result with several winners, or a split winner that is not the newest.
- `DealPartyService.undoBidOutcome` already does the per child work in a loop: `revertOrderForBidUndo(child)`, `returnQuotations`, `cancelDeal`, status to CANCELLED, lifecycle CANCELLED, `restoreParty`. This spec reuses that loop body for one child.
- Workspace: backend `dealparty` package plus `QuotationDocumentChain` on the frontend. Mode: ENHANCEMENT, web, existing stack.

## Requirements

**Rulings (recommended picks, following the "most flexible to fix, roll back or advance" rule; Ploy may override any line)**: only a split winner (a child deal) can be undone on its own · the primary winner is still undone only through the whole result (0005), because the split deals hang off it · any open result's split winner may be undone, not only the newest result's · same people as 0005 (`requireManageAccess` on the main deal) · reason optional, nobody notified · results recorded before V257 (no snapshot row) are refused here and use the whole result undo.

**Acceptance criteria**:
- **AC-1** On a child deal made by a bid split (`child_kind = BID_SPLIT`) whose winner row in `bid_outcome_party` is not undone, the owner, keyer or sales manager of the **main** deal sees **ยกเลิกผลของรายนี้** on the order step, with an optional reason. Anyone else gets 403 and does not see it.
- **AC-2** Undo does, for that one child only, what 0005 AC-3 does: the child's order is taken back (`revertOrderForBidUndo`), the child becomes CANCELLED (status and lifecycle) with the event reason "ยกเลิกผลของรายนี้", keeps its code (never reused), its quotations move back to the original party on the main deal, and that party goes back to `status_before` and leaves `AWARDED_SPLIT`.
- **AC-3** Nothing else changes: the main deal's order, bill to, headline, the primary winner, the other split winners and the not awarded contractors stay as they are.
- **AC-4** Refused with 409 and a Thai message naming the child code when the child fails the same check 0005 uses for a child (`dealQuotations.bidUndoRefusal(child)`, a bid result of its own, or a live add on order), or when the main deal is not ACTIVE. Nothing is written.
- **AC-5** The undone winner is marked on its snapshot row, so a later whole result undo (0005) skips it and still restores everything else. When every row of that result is now undone, the result itself is marked undone (`bid_outcome.undone_at`), so the next whole undo moves on to the result before it.
- **AC-6** One `BID_WINNER_UNDONE` event on the main deal records who, when, the reason, the child code and the contractor name, plus the CANCELLED event on the child. No bell, no email.
- **AC-7** A retry or a second press writes nothing and returns the current state.
- **AC-8** A split child from a result with no snapshot row (before V257) gets 409 "ใช้ ยกเลิกผลประมูล ที่งานหลัก". (Prod has none today.)
- **AC-9** After the undo the contractor is back in the running on the main deal, so the rep can record it again or leave it.

## Decision

Reuse 0005's tables and loop. Add three nullable columns to `sales.bid_outcome_party`, one endpoint, one chain field, and one button on the child deal's order step.

**Implementation skills**: none beyond the repo's own conventions (`backend/AGENTS.md`, `frontend/AGENTS.md`).

## Feature design

**Data model** (migration: next number after the highest on `origin/develop`, V262 today, so likely V263; confirm with the deployer):

| Table | Change |
|---|---|
| `sales.bid_outcome_party` | add `undone_at TIMESTAMPTZ NULL`, `undone_by BIGINT NULL REFERENCES hr.employee(employee_id)`, `undo_reason VARCHAR(500) NULL` |
| `sales.ticket_event` | re-declare `chk_event_kind` with `BID_WINNER_UNDONE` added (V257's list plus the new kind) |

No backfill. Rollback: drop the three columns, delete `BID_WINNER_UNDONE` events, re-declare the check as V257 did.

**API**: `POST /api/tickets/{childId}/bid-outcome/winner/undo` with body `{ reason?: string ≤500 }`, returns the main deal's ticket summary. The child id is in the path because the rep is standing on the child deal. The service finds the main deal (`parent_ticket_id`) and the snapshot row (`child_ticket_id = childId`). Add it to `hrApi.js` and `mockApi.js`, and regenerate the digests in `docs/api/`.

The document chain's `order` gains `winnerUndoable: boolean` and `winnerUndoRefusal: string|null`, sent only on a split child and only to a viewer who may undo (as `bidOutcomeId` is today), computed by the same function the endpoint uses.

**Service** (`DealPartyService.undoSplitWinner`): check access on the main deal, then lock the main deal, then the child (same order as 0005). Find the open snapshot row by `child_ticket_id`; none and the party is no longer `AWARDED_SPLIT` → return the current state (AC-7); none and still split → 409 (AC-8). Run the refusal (AC-4). Then run the per child steps lifted out of `undoBidOutcome` into one private method that both actions call, so the two cannot drift. Mark the row undone. If the result has no open row left, mark `bid_outcome` undone too (AC-5). Write the events.

`findOutcomeParties` (used by the whole undo and `bidUndoState`) filters `undone_at IS NULL`.

**UI**: on a split child, `QuotationDocumentChain` shows **ยกเลิกผลของรายนี้** where the undo shows today, with the refusal in one line when blocked. The dialog says what will happen ("งาน DL-…-A จะถูกยกเลิก ใบเสนอราคาจะกลับมาอยู่ที่งานหลัก") and has one optional reason field. After success it goes to the main deal. Desktop and phone sheet both.

**Value sourcing**: main deal from the child's `parent_ticket_id`; the contractor and its earlier status from the snapshot row; the child code from the child ticket; the reason from the request.

**Key invariants**: all or nothing in one transaction. Lock main then child. A child code is never reused (`countChildren` counts cancelled children). Never touches the main deal's order or any add on order.

**Security**: `requireManageAccess` on the main deal, checked before any 409. The rule lives in the backend; the mock only mirrors the shape.

**Critical tests** (extend the existing 0005 integration test, no new class): a result with two split winners, undo one, only that child is cancelled and the other stays confirmed (AC-2, AC-3) · then the whole undo restores the rest and skips the undone row (AC-5) · a deposit notice issued on the child refuses and writes nothing (AC-4) · a second press writes nothing (AC-7).

## Build plan (Tracer Bullet)

1. Migration V263 and the `undone_at` filter in `findOutcomeParties` (AC-5 data). Prove the whole undo still passes its test.
2. Lift the per child steps into one method, add `undoSplitWinner` and the endpoint (AC-2 to AC-8). Prove it with a real request on demo data with a two winner result.
3. Chain fields, button and dialog on desktop and phone, mock and digests (AC-1, AC-9). Walk it in the real app.
4. Review at medium effort, fix every finding, targeted tests, push to `develop`. Hand the deployer the SHA: minor, backend plus migration.

## Consequences

- Positive: a wrong split winner is one step to fix, no matter how many winners the result named.
- Negative: two undo buttons exist (whole result on the main deal, one winner on a child), so the how to PDF needs one more line. One more migration.
- Today's prod data has never needed this; it guards the multi winner case before a rep hits it.

## Follow-up

- How to PDF and manual: add one line under #90 when this ships.
- If reps never record a result with two or more winners, consider retiring this with 0005's whole undo as the only path.

## Rationale

Options weighed: (1) leave 0005 as is, since late winners are already undone one at a time; (2) per winner undo on split children only (this spec); (3) per winner undo including the primary, which would have to promote another winner to primary and move its quotations back onto the main deal. Option 2 was picked because Ploy asked for per winner undo, it reuses 0005's loop, and it avoids option 3's risky primary promotion.
