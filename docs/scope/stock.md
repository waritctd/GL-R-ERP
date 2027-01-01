# Scope: Stock and loans

The portal takes over the Stock Excel file: what we have, where it is, who reserved it, what is coming, and what is out on loan. Index: [index.md](index.md).

**Held, 2027-01-01.** By owner decision the built stock ledger, the opening load and the สต็อก page (spec 0031) are off `develop` and kept on the branch `hold/stock-ledger-0031` until they are ready to release. To bring them back, revert the commit that removed them and give the ledger migration a number above production. The ticks below describe that branch.

The owner split the work in two parts on 2026-12-24: the loan and return system (ระบบยืม/คืน), and the stock itself.

Owner rulings, 2026-12-24:
- Loans are tracked, not only printed. A return points at its loan, part returns work, and a loan past its 7 days shows as overdue.
- A loan moves stock from its first day. So the stock ledger (feature 53) is built before ยืม/คืน, and the two parts go live together. This replaces the ruling of 2026-12-16 that these documents do not move stock.
- The first stock release is: see stock, and reserve it. Incoming goods, the delivery cut, adjustments and ร้านค้าฝาก follow as later slices.
- Stock starts from the Stock Excel file and is marked ยังไม่นับ. A count screen comes later to correct each model.

Where the design is: the canvas "GL&R Portal Prototype", page สต็อก, boards SK01 to SK27, with the flow on SB01 and the role table on SB02 (agreed 2026-12-11). The loan and return boards DD8, DD9 and DD12 are on page การขนส่ง ขาออก, approved by the owner on 2026-12-24.

Two things to keep in mind:
- The server checks every right in the role table on SB02. Nobody but the roles named there sees cost.
- Today the code holds no stock at all. `StockReservationRequest` in `hr/ticket` is only a number that sales declare, and its comment says a stock ledger was ruled out. This plan reverses that. Feature 55 decides what happens to the declared number.

## Slice 11: See stock and reserve it

### 53. Stock ledger and opening stock from Excel · in-progress
spec [0031](../specs/0031-stock-ledger.md)

The ground every other feature here stands on. Each model has a quantity per place (a warehouse, the port, a shop that holds our goods), and every change is one ledger row with who, when and why. The admin loads the Stock Excel once as the opening balance, through a Claude session and with no import screen (owner, 2026-12-24). The data model is the costly thing to get wrong, so it is designed first: models and how they tie to the price catalogue, places, units (แผ่น, ตร.ม., กล่อง), and the Excel layout.
**Done when:** the admin can load the Stock Excel after the owner has seen what will change and said yes, every model then has a current quantity per place that equals the sum of its ledger rows, a second load never doubles anything, and the stock is marked ยังไม่นับ.
- [x] Design it (spec): `/architect stock ledger and opening stock from Excel`
- [ ] Build it: `/develop stock ledger and opening stock from Excel`
  - [x] One model from ledger to screen: tables, writing a movement, reading it on a thin สต็อก page (AC-1 to AC-8, AC-12, AC-13)
  - [x] Safe for other features: undo, the tie to the catalogue, and goods that come back to an archived model (AC-1, AC-3, AC-14, AC-16)
  - [x] The load on a test database: preview, confirm, load again. The layout is in the spec (AC-9 to AC-12, AC-15)
  - [ ] The real numbers, from a fresh Excel, after the owner approves the preview (AC-9, AC-10, AC-15)
- [x] Verify it: `/check verify stock ledger and opening stock from Excel`
- [x] Test it: `/test stock ledger and opening stock from Excel`

### 54. หน้าสต็อก for every role · needs a decision
One row per model, in place of the Stock Excel: current stock, reserved, free to sell, coming, and free after arrival. Open a row to see where the goods are. Search, filters, sorting, and the loading, empty and error states. สต็อก joins the menu of each role as on SK27, and the warehouse sees it read only. Boards SK01 to SK03 and SK25 to SK27.
**Done when:** every role on SB02 can open สต็อก on a phone and on a desktop, find a model by code, name or brand, filter and sort, and open a row to see the quantity in each place, with no cost shown, and the list loads one page at a time.
- [ ] Design it (spec): `/architect หน้าสต็อก for every role`

### 55. Reserve stock · needs a decision
A sales rep reserves from สต็อก with no งาน needed, and a manager or Sales Support can reserve for a rep. The server never lets two people take the same goods: first to reserve gets them, and the rest is marked ขาด. A reservation can be tied to a งาน later, its quantity changed, or released. Boards SK04 to SK08, SK11 and SK12. To decide: how two reservations at the same moment are kept apart, and what happens to the number sales declare today on the งาน.
**Done when:** a rep can reserve, tie to a งาน, change and release from a phone in a few taps, free to sell never goes below zero when two people reserve at once, a short reservation shows ขาด, and each right matches SB02.
- [ ] Design it (spec): `/architect reserve stock`

### 56. Reservations on the งาน, the feed and the alerts · needs a decision
The same reservations seen from the other side: on the งาน page among its goods, in การจองล่าสุด, in การจองของฉัน, and for the sales manager across the team with the oldest first. The owner of a reservation gets a bell when it is released or comes up short. Boards SK09, SK10 and SK13 to SK16.
**Done when:** a rep can reserve from the งาน page and it is tied to that งาน by itself, a new reservation shows to everyone within about 5 seconds, each rep sees their own list with the age of each line, the manager sees the whole team, and the owner is told when a reservation is released or short.
- [ ] Design it (spec): `/architect reservations on the งาน, the feed and the alerts`

## Slice 12: ระบบยืม/คืน

Built on the ledger of feature 53. It does not need reserving, so it can start as soon as 53 is done.

### 57. ใบยืมสินค้า and loans that are still out · in-progress
spec [0032](../specs/0032-loan-and-return.md)

The warehouse manager issues a ใบยืม (number GB), printed as the warehouse's own sample. The portal keeps each loan open until everything is back, lowers the stock when the goods leave, and shows which loans are out and which are past their 7 days. Boards DD8 and DD12, approved by the owner on 2026-12-24. The borrower is always an employee, a งาน is optional, the manager may extend by up to 7 days at a time, and goods that never come back are closed with a reason. Needs feature 53 first, and goes live together with 58.
**Done when:** the warehouse manager can issue a ใบยืม from a phone or a desktop and open its file, the stock of each model goes down by the quantity lent, the loan shows under ยืมอยู่ until it is fully back and under เกินกำหนดคืน after its due date, and a cancelled loan puts the stock back and never reuses its number.
- [x] Design it (spec): `/architect ใบยืมสินค้า and loans that are still out`
- [ ] Build it: `/develop ใบยืมสินค้า and loans that are still out`
  - [ ] Lend goods and see that they are out: tables, issue, stock, list, the loan's page (AC-1 to AC-4, AC-13 to AC-15, AC-17)
  - [ ] The ใบยืม is complete: the file, extend, close what is not coming back, cancel (AC-9 to AC-11, AC-16)
- [ ] Verify it: `/check verify ใบยืมสินค้า and loans that are still out`
- [ ] Test it: `/test ใบยืมสินค้า and loans that are still out`

### 58. ใบรับคืนสินค้า · in-progress
spec [0032](../specs/0032-loan-and-return.md)

The warehouse manager issues a ใบรับคืน (number GT) when goods come back. A return against a loan closes that loan, in part or in full. A return with no loan works too, from the return pile (รับคืนจากกองคืน) or from a customer. Each line carries a reason. Boards DD9 and DD12, approved by the owner on 2026-12-24. Damaged pieces count as returned but stay out of stock, and accounting still issues the credit note itself. Built after 57, and goes live together with it.
**Done when:** the warehouse manager can issue a ใบรับคืน against a loan or on its own, the stock goes up by what came back in good state, a part return leaves the rest of the loan open, a full return closes it, and the file prints as the sample.
- [x] Design it (spec): `/architect ใบรับคืนสินค้า`
- [ ] Build it: `/develop ใบรับคืนสินค้า`
  - [ ] Goods come back on a loan: part, full, damaged, cancel (AC-5, AC-6, AC-12 to AC-14)
  - [ ] Returns with no loan, the number on the งาน, and the file (AC-7, AC-8, AC-16, AC-17)
- [ ] Verify it: `/check verify ใบรับคืนสินค้า`
- [ ] Test it: `/test ใบรับคืนสินค้า`

## Slice 13: Stock keeps itself right

### 59. Incoming goods and IR · needs a decision
When import marks an inbound round as received, the stock goes up by the ordered quantity with nobody keying it, reservations made on coming goods move onto the real goods, and the rep is told. Sales Support corrects a line when fewer arrived, and the first to reserve keeps their goods. ภาพรวม IR lists every open IR. A reservation gets its IR number by itself. Boards SK18, SK19, SK22 and SK24. To decide: how a round, an IR and a stock model are matched.
**Done when:** marking a round received raises the stock once and only once, coming quantities show on สต็อก before that, a corrected receipt reworks who is short in reservation order, and ภาพรวม IR shows ordered, received, reserved, sent and left for each IR.
- [ ] Design it (spec): `/architect incoming goods and IR`

### 60. Delivery cuts stock · needs a decision
Stock goes down when the goods really leave, not when the tax invoice is issued. When the warehouse manager records a delivery, the portal cuts the stock from the place the goods left and closes the reservations of that งาน. A lost or cancelled งาน releases its reservations by itself. Board SK23. To decide: what an undone delivery does, and what happens when the delivered goods were never reserved.
**Done when:** recording a delivery lowers the stock by what was sent and closes the matching reservations, undoing the delivery puts both back, and losing or cancelling a งาน frees its reservations and tells nobody twice.
- [ ] Design it (spec): `/architect delivery cuts stock`

## Slice 14: Sales Support tools

### 61. รายการปรับ · needs a decision
Sales Support corrects stock by hand with a reason: a return, a move between places, breakage, a sample cut, a showroom piece. Every row keeps who, when and why. Board SK20. The ยืม type goes through feature 57, not through here.
**Done when:** Sales Support can record each type from สต็อก, a move changes two places and leaves the total the same, the other types change one place, and the history of a model shows every adjustment.
- [ ] Design it (spec): `/architect รายการปรับ`

### 62. ยอดขายร้านค้าฝาก · needs a decision
Some goods sit in shops that sell them for us. Sales Support keys what each shop sold, and the shop's balance and the current stock go down at once. Board SK21.
**Done when:** Sales Support can pick a shop, see what it holds, key the sold quantity for a date, never more than the shop holds, and both the shop's balance and the stock drop with a history row.
- [ ] Design it (spec): `/architect ยอดขายร้านค้าฝาก`

### 63. Stock count · needs a decision
The opening numbers come from Excel, so the page says ยังไม่นับ. The warehouse counts a model and keys what is really there, the portal records the difference as an adjustment, and the mark clears for that model. No board exists yet, so a prototype comes first. To decide: who counts, who approves a difference, and whether reserving stops during a count.
**Done when:** a counted model shows its count date in place of ยังไม่นับ, the difference is one ledger row with a name, and a count never loses a reservation.
- [ ] Design it (spec): `/architect stock count`

### 64. Stock and reservations to Excel
Sales Support, accounting and the CEO download the stock list and the reservation list as Excel, with the filters on screen applied. No cost columns.
**Done when:** each of the three roles can download both lists, the rows match the screen, and no other role can.
- [ ] Build it: `/develop stock and reservations to Excel`
