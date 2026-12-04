# 0009 Bring an old deal up to its real stage, by approval

Reps had to update every old deal and the stage gates stopped them, so the moves were made by hand with SQL. This is
the self-serve version, shaped like 0008 (deposit waiver).

## Request
Asks: the deal owner or a sales manager, with a reason, on an ACTIVE deal. One open request per deal
(`sales.stage_correction_request`, V261).

| Case | Meaning | Target |
|---|---|---|
| A | delivered, commission paid | `CLOSED_PAID` (stays ACTIVE) |
| E | delivered, commission not paid | `DELIVERED` |
| B | deposit in, no IR needed | `DELIVERY_SCHEDULING` |
| C | customer let off the deposit | `DELIVERY_SCHEDULING` |
| D | someone else keyed the deal in | the stage stays, the owner becomes the named rep |

A, B, C and E only move forward. D is its own case because the existing owner move (PR #1295) happens only as a side
effect of saving a draft quotation's พนักงานขาย, which an old deal cannot always do.

## Decision
A sales manager or the CEO, naming the request id they read. A rejection needs a reason. Approval re-checks that the
deal is still where the request found it (409 otherwise), then writes only `sales_stage`, `stage_updated_at` and a
`STAGE_CHANGED` event naming requester, approver and case. No payment, delivery, deposit-policy or lifecycle writes,
and the stage gates are bypassed for this move only. D uses the existing owner move and its guards (refused once a
commission record exists or the deal is finished).

## Move back
A sales manager or the CEO, with a reason, while the deal is still where the approved request left it: the old stage
(or old owner) is restored and the request becomes `REVERTED`. Refused (409) once a commission exists, for a stage
as for an owner.
