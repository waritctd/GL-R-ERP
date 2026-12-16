# 0007 Choose lines and quantities for each delivery round (รอบส่งของ)

**Status**: Proposed (confirmed by Ploy 2026-12-03, then widened to #96 by a later ruling, relayed by the review session)
**Date**: 2026-12-03
**Feedback**: #94 and #96. Both are the requester's asks and are strict.

## Summary

Some jobs ship in several rounds. The rep picks which items, and how many of each, go in a round. The sheet starts
with everything left, so shipping it all costs no extra tap. The remaining balance can then be billed round by
round, with an amount the rep can edit as on the deposit notice.

## Today

* Send puts every quantity not yet on a round into `sales.delivery_request_line`. The rep cannot choose.
* The round panel lists items only once the round is INVOICED.
* `sales.ticket_item` has no link back to the quotation line it came from, so a round has no money value.
* Recording a delivery already refuses more than the round covers, and goods that are not in. This stays.

## Rulings (Ploy, 2026-12-03)

1. The list starts as **everything left**. The rep lowers or removes lines.
2. A round **may exceed** what is in stock or received. Show a short hint only.
3. The issuer sees an **expected IV amount**. A different total **warns**, never blocks.
4. Expected amount is **goods value less the deposit share** (job 100,000, deposit 50%, round goods 40,000: expect 20,000).
5. Warehouse and issuer see **this round's items, plus how many pieces stay for later**. No prices for the warehouse.
> Reversed in part by spec 0027 (2026-12-16): the warehouse sees **selling prices** on the ใบจ่ายสินค้า endpoints only. Never cost, margin or commission; no other delivery screen gains prices.
6. Not requested goes to the next round. Requested but not shipped **stays on this round**.
7. **One round at a time**, as today. A round sent back keeps the picks.
8. **Sales only** edit, in DRAFT or RETURNED. Same people as today.
9. **#96 (later ruling, replaces "hint only")**: the remaining invoice amount is editable like the deposit notice, so
   stock shipped in rounds is billed only for what shipped. What the customer owes in total must not shrink.
10. Old deals with no confirmed items **pick from the quotation's lines**.
11. A net IV that records **0 received** is right. No change to the receipt rule.

## Requirements

* **AC1** A new draft shows every item with something left, filled with the full remainder. Send without touching it
  behaves as today.
* **AC2** The rep can lower a quantity or set it to 0. Picks are saved on the draft and survive leaving the sheet.
  `ส่งทั้งหมด` puts everything back.
* **AC3** Quantity is 0 up to what is left (up to 2 decimals). A round with nothing in it cannot be sent, and the sheet
  says why.
* **AC4** If what is left shrank after the picks were saved, send answers 409 naming the line and the new maximum.
  The sheet reloads with the other picks kept.
* **AC5** A line asking more than is available shows `ของเข้าแล้ว n`. It does not block.
* **AC6** From SENT onward the round lists its items to sales, warehouse and issuer. A partial round shows
  `ส่งบางส่วน · เหลือรอบหลัง n` (also on the issuer queue row and the warehouse home row).
* **AC7** The next round offers exactly what no sent round covers.
* **AC8** A returned round reopens with the same picks. While returned it holds no quantity.
* **AC9** The issuer sees `ยอดที่คาดไว้ ฿x` (goods value and deposit share under it). A typed total more than 1 baht
  away shows a warning; confirm still works. With no reliable price: no amount and no warning.
* **AC10** From a sent round the rep can make a remaining invoice `เฉพาะรอบส่งที่ n`. The total starts at that round's
  expected amount (empty when there is none) and is editable before and after issue, as today.
* **AC13** Issuing a round invoice keeps earlier round invoices issued, each with its own number. The amount the
  customer owes does not change. Each is capped at the remainder minus the other issued round invoices.
* **AC11** On an old unconfirmed deal the rep picks from the chosen quotation's goods lines, and send creates the
  order and the round with those quantities. Changing the quotation resets the picks.
* **AC12** Trips, customer pickup and record delivery work on a partial round: they act on the round's quantities only.

## Design

### Sheet (phone first)

New section `รายการในรอบนี้`, under วิธีรับของ. Collapsed to one line when untouched: `ส่งทั้งหมด · 3 รายการ · 240 แผ่น`
with `เลือกจำนวน`. Open: one row per item with description, a numeric field (decimal keypad), `จาก n`, and `ไม่ส่ง`.
Footer stays `ส่งให้คลัง`. Formal Thai copy.

### Data (one migration, next number after the highest on develop, V259, V258 is reserved by the slip PR)

* `sales.ticket_item.source_quotation_item_id BIGINT NULL`, no FK (quotation lines get rewritten). Set wherever the
  order is built from a deal quotation. Backfill only where an order's rows match the quotation's goods lines one to
  one by position and quantity; anything else stays NULL. Check the match count on a prod copy first.
* `sales.delivery_request.draft_picks JSONB NULL`: picks for an unconfirmed deal only, keyed by quotation item id.
* Confirmed deals keep draft picks in the existing `delivery_request_line`. **No rows means everything left.** Drafts
  are already left out of coverage.
* Anything that deletes or replaces order items (confirm, re-confirm, undo) must clear DRAFT round lines first, or the
  foreign key fails.

### API

* `PATCH` round (existing `UpdateRequest`): add `lines: [{itemId, qty}]` (on an unconfirmed deal `itemId` is the quotation line id). Null keeps what is
  stored. Empty list means everything left. Lines with 0 are not sent. 400 for a line of another order, a negative or
  a duplicate; 409 over the remainder.
* Send: with stored lines, send exactly those after rechecking each under the ticket lock (AC4). Without, as today.
* `LineDto`: add `remainingQty`, `availableQty` (drafts). A draft returns every item with a remainder; `coveredQty`
  is the pick.
* `RoundDto`: add `laterQty` (pieces no sent round covers), and `expected {amount, goodsValue, depositShare}`, filled
  only for the invoice grant and sales readers, always null for warehouse and import.
* Access is unchanged: `canWriteDeliveryRounds` for picks, existing read rules elsewhere.
* Add to `hrApi.js`, `mockApi.js`, regenerate `docs/api/`.

### Round invoice (#96)

* `sales.remaining_invoice.delivery_request_id BIGINT NULL`. Set means "bills this round only". NULL rows behave
  exactly as today, including the #88 rule that deposit plus this invoice is all that is owed.
* Narrow `ux_remaining_invoice_ticket_issued` to rows with no round, and add one ISSUED per round. One DRAFT per deal
  stays.
* `payableAmountSelect` ignores round invoices, so the quotation stays what is owed.
* `issue` supersedes, and takes its number from, only rows of the same round (plain rows form their own group).
* Once a deal has an ISSUED round invoice, a new plain one is refused (409): it would drop the earlier amounts. The
  last balance is billed on the last round.
* Issuing a round invoice supersedes a plain ISSUED one, so the two never stand together.
* Cap: computed remainder minus other ISSUED round invoices. A typed total is required when there is no expected
  amount.
* `RemainingInvoiceDraftRequest` gains `deliveryRequestId`. Same permission gate as today.
* Before coding, list every reader of `sales.remaining_invoice` (finance view, bundled PDFs, round documents, stage
  and deposit edit locks) and make each handle several ISSUED rows. A round attaches its own invoice.
* The PDF reuses the typed total layout and names the round. Check it with made up data: no line may suggest the
  rest is forgiven.

### Expected amount (BigDecimal, HALF_UP)

* share = Σ(line amount × round qty ÷ line qty) ÷ Σ line amounts, over the quotation's goods lines. This spreads
  document discounts by value.
* goods value = quotation total with its VAT × share.
* deposit ratio = the issued deposit notice's total ÷ quotation total with VAT; else the money received before the
  portal ÷ that total; else 0.
* expected = goods value × (1 − deposit ratio).
* The round that takes the last pieces: quotation total − deposit − earlier confirmed IV totals, never below 0.
* Orders from the pricing request route use the item's approved price. Any round line without a price: no amount.

## Calls made (Claude's, each picked to be easy to change or undo)

| Pick | Reason |
|---|---|
| Default everything left, edit per line | No extra taps, and the default is easy to change. |
| Left over quantity stays open for the next round | Nothing is closed or written off. |
| A returned round keeps its picks, editable, with `ส่งทั้งหมด` to reset | Nothing is lost and quantities stay free to change. |
| Round invoice is a nullable column, not a new document type | Existing invoices are untouched. |
| Round invoices never change what is owed | A wrong one is fixed by revising it, with no money to repair. |
| Round billing is chosen per document, not forced on partial rounds | The rep can still bill the whole remainder at once. |
| Deposit share comes from the billed deposit notice | Matches the deduction the customer was shown. |
| Warning tolerance 1 baht, warn only | Never traps the issuer, easy to tighten later. |
| No new notification, existing ones say `ส่งบางส่วน` | Less to build and to undo. |
| Rounds sent before this ships are unchanged | No live data rewrite. |

## Not in this build

* Sales recalling a sent round, warehouse editing quantities, releasing unshipped pieces from an invoiced round.
* Two rounds open at once. Partial delivery from the trip button.

## Build plan (Tracer Bullet)

1. **Pick and send** (AC1 to AC4, AC8): API, draft lines, sheet section, mock. Show it end to end first.
2. **Everyone sees it** (AC5 to AC7, AC12): panel, issuer queue, warehouse home, hints.
3. **Old deals** (AC11): migration, `draft_picks`, link set at confirm.
4. **Expected amount** (AC9): backfill, expected amount, warning.
5. **Round invoice** (AC10, AC13): column and indexes, payable rule, sheet, PDF.

Tests after code, few: send with picks and the over remainder refusal, old deal send, expected amount (deposit,
discount, last round), warehouse gets no amount, two round invoices leave payable unchanged.

**Migration**: yes (V259): three new columns and one index change, may be split per slice.
**Size**: L (slices 1 and 2 alone are M and answer #94; #96 needs slices 3 to 5).

## Consequences

A rep who never opens the list sees no change. Orders the backfill cannot match get no expected amount. Net IVs
record nothing as received, so account records the balance when it is paid.
