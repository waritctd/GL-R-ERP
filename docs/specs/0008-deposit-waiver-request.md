# 0008 No deposit by approval, and goods that need no order

Feedback #105 and #107 (sales manager). CEO ruling: a waived deposit, or a paid deposit with nothing to order, goes to
S8 รอส่ง (`DELIVERY_SCHEDULING`).

## Why the old waiver did not cover this
`POST /api/tickets/{id}/deposit-policy` has no screen, needs no approval, excludes the CEO, and after it only an
all-stock deal moves on.

## Deposit waiver request
- Asks: the deal owner or a sales manager, with a reason, once a quotation is out, while the policy is REQUIRED and no
  deposit notice exists. One open request per deal (`sales.deposit_waiver_request`, V260).
- Decides: the CEO only (narrowed from "sales manager or CEO" by spec 0034, so a waiver is not a way around the import request rule), naming the request id they read (409 if it changed). A rejection needs a reason. The quotation is not edited.
- Approval sets `deposit_policy = WAIVED`. A confirmed order moves to รอส่ง now; otherwise on confirmation.
  An import request can still be raised there (its gate is the payment track, not the stage).
- After a deposit notice is issued the old rule stands: 409, it needs a credit note.

## Goods arrived, nothing ordered
Owner, sales manager or CEO, with a reason: deposit received (or not required), no issued import request, no live
purchase order, no fulfilment status yet. It records the goods as received (the same writes as a warehouse receipt), so
delivery works and stock commission figures are untouched. No approval.

## Not done
The older direct `deposit-policy` endpoint is unchanged (no screen calls it).
