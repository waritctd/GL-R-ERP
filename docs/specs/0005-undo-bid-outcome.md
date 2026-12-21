# 0005 Undo a bid result (ยกเลิกผลประมูล)

**Date**: 2026-12-03
**Status**: Proposed (content approved by Ploy on 2026-12-03, "Approve, build it")

## Summary

Today a rep can undo an order confirmed straight from a quotation, but not one confirmed through **บันทึกผลประมูล** (the bid result). A rep who picks the wrong winner is stuck (feedback #90). This adds one action, **ยกเลิกผลประมูล**, that takes back the latest bid result on a deal: every winner, every child deal it split off, and every contractor it marked as not awarded. Ploy ruled on every choice on 2026-12-03.

## Context

`DealPartyService.recordBidOutcome` does all of this in one transaction:
- it forks each extra winner into a child deal `<code>-A`, `-B` (`parties.forkChild`), moves that winner's quotations there, marks the winner `AWARDED_SPLIT`, and confirms the order on the child;
- it marks the other bidders `NOT_AWARDED` with a reason, or leaves them waiting (`KEEP_WAITING`);
- it makes the primary winner the bill-to and the headline, marks it `AWARDED`, and confirms its order (this sets `status_before_award`, V225);
- it writes one `BID_OUTCOME_RECORDED` event.

`DealQuotationService.undoOrderConfirmation` refuses any deal where `UndoFacts.bidOrSplit` is true, so no path back exists.

## Requirements

**Rulings (Ploy, 2026-12-03)**: undo the whole result at once · refuse when any deal it touched has moved on, and name what blocks it · the child deal becomes cancelled and keeps its code · the same people who can record a result can undo it · contractors go back to exactly the status they had before · only the latest result can be undone, newest first · the reason is optional and nobody is notified · results recorded before this ships can be undone best effort.

**Acceptance criteria**:
- **AC-1** On a deal whose latest bid result is not undone, the owner, keyer or sales manager (`requireManageAccess`) sees **ยกเลิกผลประมูล**, with an optional reason. Anyone else gets 403, and the action is hidden for them.
- **AC-2** Undo puts the primary deal back where it was before the result: order confirmation taken back (same writes as `undoOrderConfirmation`: the ticket goes back to draft, payment status NULL, stage back, the deal's lines and DRAFT deposit notices deleted, the confirmation's events deleted), bill-to and headline back to their values from before, and the primary winner back to the status from before.
- **AC-3** Each child deal the result created becomes CANCELLED (lifecycle) with the reason "ยกเลิกผลประมูล". It keeps its code, and that code is never reused. Its quotations move back to the original party on the primary deal. That party leaves `AWARDED_SPLIT` and goes back to the status from before.
- **AC-4** Each contractor the result marked `NOT_AWARDED` goes back to the status and not awarded reason it had before.
- **AC-5** Undo is refused with 409 and a Thai message that names the deal code and the document when any deal it touches (the primary or any child) would fail `undoRefusal`, ignoring its `bidOrSplit` rule. That covers an issued deposit notice, a receipt, a remaining invoice, an IR, a delivery, a forwarded round, a manual stock decision, or a stage past ORDER_RECEIVED. Nothing is written.
- **AC-6** Only the latest result that is not yet undone can be undone. After that, the result before it (if any) becomes the latest. A request naming an older result gets 409.
- **AC-7** One `BID_OUTCOME_UNDONE` event on the primary deal records who, when, the reason, and which child codes were cancelled. No bell and no email.
- **AC-8** A result recorded before this ships (no snapshot row) can still be undone. Each piece is rebuilt from what exists: the primary from `status_before_award`, the split winners from parties marked `AWARDED_SPLIT` and the matching `DEAL_SPLIT_FROM_PARENT` child, and the `NOT_AWARDED` contractors set by that result go back to `QUOTED`. The bill-to stays as it is.
- **AC-9** After the undo the rep can record a new bid result, or confirm an order directly, as if the old result never happened.
- **AC-10** Pressing the button twice, or a retry, writes nothing the second time and returns the current state.

## Feature design

**Data model** (migration: next free number after the highest on `origin/develop`, V256 today, so likely V257; confirm with the deployer):

| Table | Columns |
|---|---|
| `sales.bid_outcome` | `id` PK · `ticket_id` FK → ticket · `recorded_by`, `recorded_at` · `bill_to_customer_id_before`, `bill_to_name_before`, `bill_to_contact_id_before`, `headline_party_id_before` (all nullable) · `undone_at`, `undone_by`, `undo_reason` (nullable) |
| `sales.bid_outcome_party` | `outcome_id` FK → bid_outcome · `party_id` FK → deal_party · PK (outcome_id, party_id) · `role` (`PRIMARY` / `SPLIT_WINNER` / `OTHER`) · `status_before`, `not_awarded_reason_before` · `child_ticket_id` (nullable, SPLIT_WINNER only) |

`recordBidOutcome` writes one `bid_outcome` row and one `bid_outcome_party` row per party it changes, inside its own transaction, before it changes them. `deal_party.status_before_award` stays as it is, for the single undo.

**API**: `POST /api/tickets/{id}/bid-outcome/undo` with body `{ reason?: string ≤500, outcomeId?: number }` returns the ticket summary. `outcomeId`, when sent, must be the latest result that is not undone (409 otherwise), so a stale retry cannot undo the wrong one. The document chain's `order` gains `bidUndoable: boolean` and `bidUndoRefusal: string|null`, computed by the same function the endpoint uses. Add the method to `hrApi.js` and `mockApi.js`, and regenerate the digests in `docs/api/`.

**UI**: in `QuotationDocumentChain`, where today's undo shows for a direct confirm, a deal confirmed by a bid result shows **ยกเลิกผลประมูล** instead. When the undo is refused, the step shows the reason in one line so the rep knows who to ask. The dialog lists what will happen (the child codes that will be cancelled) and has one optional reason field. Desktop and phone sheet both.

**Value sourcing**: earlier bill-to and headline come from `bid_outcome.*_before`, or for an old result the bill-to stays as it is now. A contractor's earlier status comes from `bid_outcome_party.status_before`, or for an old result from `status_before_award` (primary) and `QUOTED` (others). Which children to cancel comes from `bid_outcome_party.child_ticket_id`, or for an old result from `DEAL_SPLIT_FROM_PARENT` children made in the same transaction as that `BID_OUTCOME_RECORDED` event. The reason comes from the request.

**Key invariants**: all of it or none of it, in one transaction. Lock the primary ticket first, then the children in id order. A child code is never reused (`countChildren` counts cancelled children too). An undo never touches a later add-on (`ADD_ON`) deal.

**Security**: `requireManageAccess` on the primary deal, checked before any 409. The rule lives in the backend; the mock only mirrors the shape.

**Critical tests** (revise `BidOutcome` and undo-confirm integration tests, keep them few): one result with two winners and one loser goes back exactly (AC-2, AC-3, AC-4) · an issued notice on the child is refused, the message names the child, and nothing changes (AC-5) · an old result with no snapshot is undone (AC-8) · a second press changes nothing (AC-10).

## Build plan (Tracer Bullet)

1. Migration plus snapshot writes in `recordBidOutcome` (AC-8 data and the new rows). Show a recorded result's rows on demo data.
2. Undo service and endpoint for the main path, with a refusal per deal (AC-2 to AC-7, AC-10), plus `bidUndoable` on the chain. Prove it with a real request on demo data.
3. Fallback for old results (AC-8).
4. UI button and dialog, desktop and phone, plus mock and digests (AC-1, AC-9). Walk it in the real app.
5. Review at medium effort, fix every finding, targeted tests, then push to `develop`. Hand the deployer the SHA and say "minor, backend plus migration".

## Consequences

- Positive: a wrong bid result is a one step fix for the rep. #90's deal can be undone once its child's deposit notice is cancelled, with no hand data change.
- Negative: two new tables; `recordBidOutcome` writes a little more; cancelled child deals stay in lists as history.
- The fallback for old results can't restore the bill-to or a contractor's NEGOTIATING status. Ploy accepted that.

## Follow-up

- For #90 itself: account cancels the child deal's issued deposit notice first (it blocks the undo per AC-5), then the rep undoes the result once this ships.
