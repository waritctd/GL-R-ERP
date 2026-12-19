# 0029. Bill some lines and quantities on the remaining notice (request #145)

**Date**: 2026-12-19
**Status**: Accepted (Ploy, 2026-12-19: all five recommendations taken, build it)
**Requests**: #145 (BLOCKED, sales manager), building on #88 (typed amount, released 12-02) and #96 (round billing, released 12-04)

## Summary

A rep cannot raise a ใบแจ้งยอดส่วนที่เหลือ for only some lines or some quantities. This is a missing capability, not a
regression. #88 added a typed total and #96 added billing per delivery round, but neither does what the reporter asks.
We recommend one change: a remaining notice can bill **picked lines and quantities**. A deal can have several of
these notices, each with its own number. None of them changes what the customer owes. Account confirms money as it
does today, and the deal reaches FULLY_PAID when everything is paid. This reuses the round invoice rules from spec 0007, without
the need for a sent delivery round.

## The request

#145 refers to #88 and #96. The reporter says the feature "went back to how it was". It still cannot change the amount
or quantity for only the lines being billed. Two cases:

1. Goods arrive at different times, so only what arrived is billed.
2. The customer wants to pay for only some lines, or some of the quantity.

The request came from the quotation list (`/quotations`), not from the delivery tab.

## What exists today (read from the code and prod, 2026-12-19)

| Tool | What it does | Why it does not solve #145 |
|---|---|---|
| Typed total (#88), `RemainingInvoiceDraftRequest.typedTotal` | The rep types the VAT inclusive total. The PDF prints **every** line, then a `ส่วนลด / ปรับยอด` line. | It cannot say which lines are billed. Worse, a plain issued invoice **redefines what is owed** (`issuedDocumentsPayable`: deposit + this invoice). A partial amount typed here makes the rest look forgiven, and paying it can make the deal FULLY_PAID. |
| Second plain invoice | Issuing a plain invoice supersedes every other issued one on the deal. | There is only ever one plain bill. Partial bills cannot stand side by side. |
| Round invoice (#96, spec 0007), `deliveryRequestId` | Bills one **sent** delivery round. Several can stand at once, each capped, and they never change what is owed. | It needs the warehouse to have sent a round first. It is reachable only from the delivery tab, not from the quotation page. It cannot cover "the customer pays for some lines" when nothing ships. The items on its PDF are still the full list with a `หัก ส่วนที่ไม่ได้เรียกเก็บในรอบส่งนี้` line. |

Prod (read only, 2026-12-19): 15 issued remaining invoices, all plain, 1 with a typed total. **No round invoice has
ever been issued.** The path #96 shipped is not used.

## Options

### A. Line picked partial notices (recommended)

The remaining notice dialog gets a `เรียกเก็บบางรายการ` switch. When on, it lists the lines with a quantity field each,
the same way the round sheet does (spec 0007). The rep lowers quantities or sets a line to 0. The notice prints only
the picked lines at the picked quantities. Several partial notices can be issued on one deal. They never change what is
owed. When the switch is off, the dialog works as it does today.

* Fits both cases in #145, from the quotation page or the deal, with no warehouse step.
* Reuses spec 0007's money rules (cap, owed amount unchanged, its own number each, `laterRoundHoldsMoney`) and its value
  share formula.
* Easy to undo: one nullable column. Existing invoices are untouched. A wrong partial notice is fixed by revising it,
  with no money to repair.

### B. Typed total that does not change what is owed

Keep the full line list and only change the meaning of the typed total for a new "partial" kind. It has a smaller
build, but the customer's document does not say what is being paid for. The reporter asks for lines and quantities by
name. This is not enough.

### C. Route everything through delivery rounds

Teach reps to send a round first and bill it from the delivery tab. This does not cover case 2 (nothing ships), and
prod shows nobody uses it. Rejected.

## Recommended design (option A)

### Rules

1. **What is owed never changes.** A partial notice is left out of `issuedDocumentsPayable`, the same way round
   invoices are. Only the quotation (less credit notes) defines what is owed.
2. **Several partial notices per deal.** Each has its own number (its own `base_number` chain) and is revised on its
   own, as round invoices are.
3. **Picked quantity per line**: 0 up to what is left. What is left = the line's quantity less the quantity on every
   other ISSUED partial notice and round invoice. Up to 2 decimals. A notice with nothing picked cannot be saved.
4. **Amount** starts at the picked lines' value less their deposit share (formula below). The rep can still type a
   total (#88), capped at the remainder less the other issued partial and round invoices (spec 0007's `roundCap`).
5. **The last notice**: when the picks take everything left, the expected amount is the remainder (quotation total
   less the deposit less earlier partial notices), never below 0. This absorbs rounding.
6. **Plain and partial do not mix.** Once a deal has an ISSUED partial or round invoice, a new plain one is refused
   (409, as `ROUND_BILLED` today). The last balance is billed by a partial notice that picks everything left. Issuing
   the first partial notice supersedes a standing plain one.
7. **A round invoice is a partial notice prefilled from its round.** The round keeps its link
   (`delivery_request_id`). Its picks start at the round's quantities and stay editable. Both kinds use one
   "already billed" count, so a line is never billed twice.
8. **Discount lines** (negative quantity on the quotation) are not picked. They are spread by value through the deposit
   share formula, as in spec 0007.

### Money (BigDecimal, HALF_UP, 2 decimals)

* share = Σ(line amount × picked qty ÷ line qty) ÷ Σ line amounts, over goods lines.
* goods value = quotation total with VAT × share.
* deposit share = goods value × deposit ratio. The deposit ratio is the issued deposit notice's total ÷ the quotation total with VAT, else the
  money received outside the portal ÷ that total, else 0. This is the same as spec 0007.
* expected = goods value − deposit share. Rule 5 applies to the last notice.
* Partial notices together never ask more than the quotation total less the deposit. The cap enforces this.

### PDF

* Only the picked lines, each at the picked quantity and its line amount.
* `หัก มัดจำ (ส่วนของรายการในใบนี้)` with the deposit share, not the whole deposit.
* A typed total prints the existing `ปรับยอด` line so the lines add up (#88).
* Header note: `ใบแจ้งหนี้บางส่วน ครั้งที่ n`. No outstanding line on the PDF (ruling Q3); it shows on screen only.
* No line may suggest the rest is forgiven. Check this with made up data.

### Payment confirmation and FULLY_PAID

* Account confirms balance money on the deal as today (`payment_receipt` kind BALANCE). Receipts are pooled per deal.
  None of them is tied to a notice.
* FULLY_PAID stays `paid ≥ payable` (`TicketService#reconcilePaymentStatus`). With several partial notices, the deal
  stays AWAITING_FINAL_PAYMENT until all the money is in. It does not reach FULLY_PAID after the first one.
* Each partial notice shows `ชำระแล้ว / ค้าง` on screen. Receipts are allocated to notices in issue order, oldest
  first. This is display only and nothing is stored. `laterRoundHoldsMoney` stops a notice from growing when its money
  was already counted for a later one.
* The Express AI number (V272) stays per notice.

### Screen (phone first, งาน wording)

* The remaining notice dialog, on the quotation page and on the deal, gets `เรียกเก็บบางรายการ` (off by default, so the common
  full bill costs no extra tap). When on, there is one row per line: description, number field (decimal keypad),
  `จาก n` (what is left), `ไม่เรียกเก็บ`. A footer shows the live expected amount and the deposit share under it.
* The deal's payment section lists each partial notice: number, amount, paid or outstanding, then `ค้างเรียกเก็บ ฿x`
  for what no notice covers yet.
* Formal Thai copy. The canvas boards (made up data) are listed at the end.

### Data (one migration, the next number after the highest on `origin/develop`, V289 today)

* `sales.remaining_invoice.partial BOOLEAN NOT NULL DEFAULT false`. A row with `delivery_request_id` set is
  treated as partial too, so old round rows need no backfill.
* `sales.remaining_invoice_item.source_line_key TEXT NULL` names the quotation or deposit notice line it bills, so
  "already billed" can be summed. It is NULL on every existing row, and those rows count as full.
* Unique indexes: keep one DRAFT per deal. Keep one ISSUED plain per deal. Partial rows are one ISSUED per chain
  (`base_number`), like the per round index.

### API

* `RemainingInvoiceDraftRequest` gains `partial Boolean` and `lines [{lineKey, qty}]`. Null keeps what is stored.
* `RemainingInvoiceOptionsDto` gains `lines [{lineKey, description, unit, qty, billedQty, leftQty}]` and
  `expected {amount, goodsValue, depositShare}`.
* `RemainingInvoiceDocumentDto` gains `partial`, `paidAmount` and `outstanding` (display allocation).
* The permissions do not change (`requireDepositNoticeIssueGate`). Add the changes to `hrApi.js` and `mockApi.js`, and
  regenerate `docs/api/`.
* Before coding, list every reader of `sales.remaining_invoice` (payable, finance view, account slip queue, document
  chain, bundled PDFs, deposit edit lock, weekly report and digest) and make each one handle several ISSUED partial rows.
  Spec 0007 already did this for rounds. Reuse its filters (`delivery_request_id IS NULL` becomes `NOT partial AND
  delivery_request_id IS NULL`).

## Acceptance criteria

* **AC1** With the switch off, the dialog, PDF and money work exactly as today.
* **AC2** With the switch on, every line with something left shows that amount in full. The rep can lower each line or
  set it to 0. Saving with nothing picked is refused, and the dialog says why.
* **AC3** The PDF lists only the picked lines and quantities, the deposit share, and `ใบแจ้งหนี้บางส่วน ครั้งที่ n`.
  The lines add up to the total.
* **AC4** Two partial notices on one deal both stay ISSUED, with different numbers. The deal's payable amount does not
  change after either one.
* **AC5** The second notice offers only what the first did not bill. A pick over what is left is refused (409, naming
  the line and the new maximum).
* **AC6** Confirming money equal to the first notice does not make the deal FULLY_PAID. Confirming the rest does.
* **AC7** After a partial notice is issued, a plain notice is refused with a message pointing to `เรียกเก็บบางรายการ`.
* **AC8** A round invoice opens prefilled with its round's quantities and counts against the same "already billed".
* **AC9** The typed total still works on a partial notice, capped as in spec 0007.

## Build plan (Tracer Bullet)

1. **One partial notice end to end**: column, picks, money, PDF, dialog switch on the quotation page. Show it running.
2. **Several per deal**: indexes, cap, "already billed", plain refused, payment section list with paid/outstanding.
3. **Rounds join**: round invoice prefilled as a partial notice. Remove the old `หัก ส่วนที่ไม่ได้เรียกเก็บ` path.

## Calls made (Claude's, each easy to change or undo)

| Pick | Reason |
|---|---|
| Partial notices never change what is owed | A wrong one is fixed by revising it, with no money to repair. This is the same rule as spec 0007. |
| One nullable column, no new document type | Existing invoices and numbering stay as they are. |
| Switch off by default | The usual full bill costs no extra tap. |
| Deposit deducted pro rata per notice | Every notice reads correctly alone, and the sum matches the deposit. |
| Receipts stay pooled per deal; allocation is display only | Account's confirm flow does not change, and nothing new is stored. |
| Last notice takes the exact remainder | Rounding never leaves 0.01 open. |

## Rulings (Ploy, 2026-12-19)

All five recommendations accepted: deposit pro rata on each notice; the switch for everyone who can issue the notice today; outstanding after this notice shown on screen only, not on the PDF; receipts pooled per deal with display-only allocation, oldest first; the plain typed total stays as it is (#88), no warning.

## Questions Ploy answered

1. **Deposit on partial notices.** Pro rata on each notice (recommended), or the whole deposit on the first notice, or
   the whole deposit on the last?
2. **Who sees the switch.** Everyone who can issue the remaining notice today (recommended), or sales managers only?
3. **PDF footer.** Print `ยอดคงเหลือหลังใบนี้ ฿x` on the customer's document, or keep it off the PDF and show it on screen only?
4. **Payment confirm.** Keep receipts pooled per deal with display-only allocation (recommended), or must account pick
   which notice a payment pays?
5. **The standing typed total.** On a plain notice it still redefines what is owed (#88). Keep that as is (recommended,
   it is the discount and round number case), or should a typed total below the remainder now warn "the rest will not
   be billed"?

## Canvas boards

On the GL&R Portal Prototype canvas, page เอกสารขาย, row "คำขอ #145", made up data only:

* **PI1** `PI1-PartialNoticePick-Phone`: the remaining notice sheet with `เรียกเก็บบางรายการ` on, picks per line, live total.
* **PI2** `PI2-PartialNoticeList-Phone`: the job's money section with two partial notices, paid and outstanding, and the plain notice refused.
* **PI3** `PI3-PartialNoticePdf`: the A4 PDF of partial notice 1, with the Q3 footer line marked as a question.
