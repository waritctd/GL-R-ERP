# 0010. Credit note (ใบลดหนี้) for short or damaged goods

**Date**: 2026-12-04

Sales manager's money flow: goods short or damaged means a credit note or a refund. Until now nothing could lower what a
deal owes.

## Rules
- Only `account` issues, cancels and refunds. `account` (inside its deal scope), `ceo`, `sales_manager` and the deal's
  owner or keyer read. Nobody else.
- A credit note belongs to one deal and names the invoice it reduces: the issued remaining invoice, a delivery round's
  tax invoice, or a typed number (an invoice made in Express, with its amount when known). The note carries the
  customer that invoice was issued to.
- It has a reason (`SHORT`, `DAMAGED`, `OTHER`) with a required text, and lines (description, quantity, unit, unit price
  before VAT). Line amount = quantity x unit price, 2 places, HALF_UP. VAT is 7% of the line sum, or none when the deal
  carries no VAT. Total = sum + VAT.
- The total may not exceed what the deal still owes before refunds: `payable` must stay 0 or more.
- **Amount due = what the documents say, minus all issued credit notes.** One rule in
  `TicketRepository.payableAmountSelect`, so the finance page, dashboards, the overdue list, the slip prefill and the
  final payment all follow it.
- An issued invoice is never rewritten. The credit note is the document that lowers it, and prints the invoice amount,
  the credit and the corrected amount.
- The commission base (pre-VAT quotation total) is unchanged. The commission invoice screen's default gross and
  mismatch flag read the amount due, so they now see it net of credit notes. Whether a credit note should lower
  commission is the commission owner's separate call.
- Tax invoices of later delivery rounds are capped on the amount before credit notes, so a credit on goods already
  invoiced is not taken twice.
- Issuing does not move the payment status or the stage. If the credit leaves nothing owing, account closes it with the
  existing รับเงินครบ.
- **Refund**: when the money received is above the new amount due, account records a refund up to the difference. It is
  an ordinary `ADJUSTMENT` receipt (money out) that points at the credit note, so paid totals stay correct. The bank
  transfer itself happens outside the portal.
- **Cancel** (a mistake): allowed with a reason while no refund points at the note, unless the deal is `FULLY_PAID` and
  cancelling would leave it short. The row stays, marked cancelled.

## Data
`V262__credit_note.sql`: `sales.credit_note` (header, status `ISSUED` / `CANCELLED`, lines as `jsonb`, they are only
read back with their note) and `sales.payment_receipt.credit_note_id`. Number `CN<yy><5 digits>` per Buddhist year from
`sales.document_sequence`, doc type `CN_GLR`.

## API
| Endpoint | Auth |
|---|---|
| `GET /api/tickets/{id}/credit-notes` (list, invoice choices, refundable, VAT rate) | readers |
| `POST /api/tickets/{id}/credit-notes` | account |
| `POST /api/credit-notes/{id}/cancel` | account |
| `POST /api/credit-notes/{id}/refund` | account |
| `GET /api/credit-notes/{id}/file` (PDF) | readers |

## Screens
The finance deal page and the sales deal page (money tab) share one ใบลดหนี้ card. Account gets ออกใบลดหนี้, บันทึกคืนเงิน
and ยกเลิก. Everyone else reads and opens the PDF. The rep and the deal owner get a bell notice when one is issued.

## Not done
A line picker from the invoice's items (lines are typed, which also covers Express invoices). A credit note on a lost or
cancelled deal. Commission adjustment.
