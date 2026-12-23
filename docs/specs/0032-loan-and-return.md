# 0032. ใบยืมสินค้า and ใบรับคืนสินค้า (loans that are tracked until the goods are back)

**Date**: 2026-12-24
**Status**: Proposed

## Summary

The warehouse manager issues a ใบยืม (number GB) when goods are lent, and a ใบรับคืน (number GT) when goods come back. The portal keeps each loan open until every piece is returned or written off, and shows which loans are late. A loan lowers the stock and a return raises it, through the ledger of spec 0031, from the first day. This is built after that ledger.

## Context

Goods leave the warehouse on loan with a paper form, and nothing records what is still out. The form says 7 days, but nobody can see which loans are past that. The stock that the portal is about to keep would be wrong on day one if loans did not move it.

The same warehouse form for returns is also used with no loan at all: goods from the return pile (กองคืน), and goods a customer sends back.

The sister paper ใบจ่ายสินค้า is live (spec 0027) and moves nothing. It gives us the patterns for the number, the cancel, the PDF, the Excel file and who may read. A loan is different in one way that matters: it has a life after it is issued.

**This spec depends on spec 0031**, read on branch `claude/stock-ledger-spec-b71989` at 7586c460e, status Proposed. Its contract (`StockLedger.post`, `StockLedger.reverse`, the types `LOAN_OUT`, `LOAN_RETURN` and `RETURN`) is used as written there. If it changes before it is built, check the stock part of this spec again.

**Boards the owner approved on 2026-12-24** (canvas "GL&R Portal Prototype", page การขนส่ง ขาออก): [DD8 ใบยืม](https://claude.ai/artifact/McBHimQPTwvjvm7TtUndyA#artboard-DD8-Form-Loan), [DD9 ใบรับคืน](https://claude.ai/artifact/McBHimQPTwvjvm7TtUndyA#artboard-DD9-Form-Return), [DD12 print forms](https://claude.ai/artifact/McBHimQPTwvjvm7TtUndyA#artboard-DD12-Loan-Return-Print).

**Owner rulings**

From 2026-12-16, still standing:
1. Only the warehouse manager issues these papers. They are made by the system, as the quotation is.
2. The print follows the warehouse's samples: F-WH-012(1) for ใบยืม, F-WH-001(2) for ใบรับคืน.
3. Price columns stay on the ใบยืม and are editable. The warehouse may see selling prices.
4. No new tab. The ส่งของออก screen gains the filters ยืมอยู่ and เกินกำหนดคืน.
5. A return may have no loan and no customer. Each line carries a reason.

From 2026-12-24:
6. Loans are tracked, part returns work, and stock moves from the first day.
7. The borrower is always an employee. The goods may be with a customer, a shop, or used inside the company.
8. A งาน is optional.
9. The warehouse manager may extend a loan, with a reason, to at most 7 days from today each time, as often as needed.
10. Damaged pieces count as returned but do not go back into stock.
11. The ใบรับคืน handles goods only. Accounting issues the credit note itself (spec 0010) and sees the ใบรับคืน number on the งาน.
12. ยืม leaves the stock adjustment screen (SK20). A loan goes only through a ใบยืม.
13. Goods that never come back are closed by the warehouse manager with a reason. Stock does not rise.
14. When a place shows less than what leaves, allow it and flag it (given in the ledger session). DD8 and DD9 were corrected to say this after the owner approved them.

## Requirements

**User stories**:
- As the warehouse manager, I want to lend goods and take them back in a few taps, so that the paper, the stock and the list of what is out agree.
- As the warehouse manager, I want to see what is late, so that I can ask for it.
- As a sales rep, I want to see the loans of my งาน and the ones I borrowed, so that I return them in time.
- As accounting, I want to see that a customer sent goods back, so that I can issue the credit note.

**Acceptance criteria**:
- **AC-1**: The warehouse manager can issue a ใบยืม from a phone or a desktop, with or without a งาน. It gets the next `GB-YYMM-NNNN` number and can be opened as PDF and Excel.
- **AC-2**: Issuing lowers the stock of each model by the quantity lent, at the chosen warehouse. The paper and the stock are saved together or not at all.
- **AC-3**: A loan shows under ยืมอยู่ while any piece is out. It shows under เกินกำหนดคืน from the day after its due date. Both filters carry a count.
- **AC-4**: The loan's own page shows, per line and in total, what was lent, returned and is still out, and its history.
- **AC-5**: A ใบรับคืน against a loan can take back part or all. What is left stays open, and a full return closes the loan by itself. A line can never return more than is still out, even when two people save at once.
- **AC-6**: Good pieces raise the stock. Damaged pieces reduce what is still out and print on the paper, but do not raise the stock.
- **AC-7**: A ใบรับคืน can be issued with no loan, from กองคืน or from a customer. Every line has a reason, and the stock rises by the good pieces.
- **AC-8**: A customer return changes no invoice, payment or credit note. Its number shows on the งาน when one was picked.
- **AC-9**: The manager can extend a loan with a reason. The old date, new date, reason and name stay in the history. Stock does not change.
- **AC-10**: The manager can close what never came back as หาย, ลูกค้าซื้อไว้ or อื่น ๆ, with details, and can undo that with a reason. A closed loan leaves both filters, its page shows the pieces as closed, and stock does not change.
- **AC-11**: A ใบยืม with no active ใบรับคืน can be cancelled with a reason. The stock goes back, the paper stays readable marked ยกเลิก, and its number is never used again.
- **AC-12**: A ใบรับคืน can be cancelled with a reason. Its stock comes off again and the loan is owed those pieces again.
- **AC-13**: Short stock never blocks a loan or a cancel. The screen warns first, and the saved answer says which model went below zero.
- **AC-14**: Pressing the button twice, or sending again after a lost connection, makes one paper and moves stock once.
- **AC-15**: Only the warehouse manager can write. Sales see the papers of their own งาน and the loans they borrowed, read only. The import role gets 403.
- **AC-16**: Both print forms carry the fields and form numbers on DD12. A ใบยืม with no prices prints 0.00.
- **AC-17**: An item that is not in the stock list can be typed in. It prints and is tracked, but moves no stock.

## Options considered

### Option 1: Two documents, and work out the rest

A loan and a return are two papers with lines. What is still out, overdue and fully returned are worked out from the lines each time they are read.

**Pros**: the figures cannot drift from the papers; cancelling a return needs no repair of the loan.
**Cons**: every list read joins the return lines.

### Option 2: Store the returned quantity and the state on the loan

**Pros**: the list is a plain read.
**Cons**: a second copy of the truth. Every return, cancel and write off must update it correctly, and overdue would need a nightly job.

### Option 3: One paper table for ใบจ่าย, ใบยืม and ใบรับคืน

**Pros**: one number counter, one list, one print path.
**Cons**: the three have different fields and rules, most columns would be empty, and it means changing a live feature.

## Decision

**Chosen option**: Option 1: two documents, and work out the rest.

They live in a new package `hr/goodsloan`, beside `hr/goodsissue`. The number, cancel, PDF and Excel patterns are copied from spec 0027. All stock goes through `StockLedger`.

**Implementation skills**: `ui-revamp` (vendored, `.agents/skills/ui-revamp/`) · `frontend-design` (`julianoczkowski/designer-skills`, `.agents/skills/frontend-design/`)

## Rationale

A few loans a day is a small list, so a join costs nothing that matters, and the ledger made the same choice for the same reason. Storing the state would make cancelling a return the riskiest action in the feature, because it would have to undo figures instead of simply no longer counting.

A shared table looks tidy but would tie a live paper with prices and no stock to papers that move stock. Three small things that look alike are easier to change than one that serves three masters.

The borrower is an employee because somebody must answer for the goods. A shop that sells goods for us is consignment (feature 62), not a loan.

## Feature design

**Data model sketch** (schema `sales`; one migration, next free number on `origin/develop` at build time, after the ledger's)

`warehouse_doc_counter`: `prefix` (`GB`, `GT`) and `ym` char(4) as the key, `last_seq`. It only grows. `goods_issue_counter` is left alone.

`goods_loan`

| Column | Type | Notes |
|---|---|---|
| `goods_loan_id` | bigserial | primary key |
| `doc_number` | text, required, unique | `GB-YYMM-NNNN` |
| `client_key` | uuid, required, unique | made by the form, for AC-14 |
| `request_hash` | text, required | SHA-256 of the request as sent, to tell a retry from a changed form |
| `ticket_id` | FK `sales.ticket`, nullable | the งาน |
| `borrower_id` | FK `hr.employee`, required | |
| `borrower_name`, `borrower_phone` | text, required, nullable | frozen for the paper |
| `holder_kind` | text, required | `CUSTOMER`, `SHOP`, `INTERNAL` |
| `customer_code`, `holder_name`, `address`, `contact_name`, `qt_number`, `reference` | text, nullable | frozen; `reference` is the งาน code and project; `holder_name` is required for `CUSTOMER` and `SHOP` |
| `stock_place_id` | FK `stock_place`, required | kind `WAREHOUSE` or `SHOWROOM` |
| `loaned_on` | date, required | not in the future |
| `original_due_on`, `due_on` | date, required | `due_on` moves with an extension |
| `note` | text, nullable | |
| `net_amount`, `vat_amount`, `total_amount` | numeric(14,2), required | |
| `status` | text, required | `ISSUED`, `WRITTEN_OFF`, `CANCELLED` |
| `stock_event_id` | FK `stock_event`, nullable | null only when every line was typed in |
| `issued_by`, `issued_at`, `cancelled_by`, `cancelled_at`, `cancel_reason` | | as `goods_issue` |

`goods_loan_line`: `goods_loan_line_id`, `goods_loan_id` (FK), `line_no`, `stock_model_id` (FK, nullable for a typed item), `item_code` (nullable, some models have no code), `description`, `qty_requested` and `qty_lent` numeric(12,2), `unit_price` numeric(14,4) nullable, `amount` numeric(14,2), `line_note`. Check `0 < qty_lent <= qty_requested`. A model appears once per loan.

`goods_loan_log`, only ever added to: `goods_loan_id`, `kind` (`EXTENDED`, `WRITTEN_OFF`, `REOPENED`), `old_due_on`, `new_due_on`, `write_off_kind` (`LOST`, `BOUGHT`, `OTHER`), `qty`, `reason`, `actor_id`, `created_at`.

`goods_return`

| Column | Type | Notes |
|---|---|---|
| `goods_return_id` | bigserial | primary key |
| `doc_number` | text, required, unique | `GT-YYMM-NNNN` |
| `client_key`, `request_hash` | required, the key unique | as on `goods_loan` |
| `source` | text, required | `LOAN`, `PILE`, `CUSTOMER` |
| `goods_loan_id` | FK, nullable | set exactly when `source` is `LOAN` |
| `ticket_id` | FK, nullable | the loan's งาน, or the one picked for `CUSTOMER` |
| `customer_code`, `customer_name`, `address`, `contact_name`, `returned_by_name` | text, nullable | frozen |
| `stock_place_id` | FK, required | kind `WAREHOUSE` or `SHOWROOM` |
| `returned_on` | date, required | not in the future, not before the loan |
| `note` | text, nullable | |
| `status` | text, required | `ISSUED`, `CANCELLED` |
| `stock_event_id` | FK, nullable | null when no good stock piece came back |
| `issued_*`, `cancelled_*`, `cancel_reason` | | as above |

`goods_return_line`: `goods_return_id` (FK), `line_no`, `goods_loan_line_id` (FK, set exactly for a loan return), `stock_model_id` (nullable), `item_code`, `description`, `qty_good`, `qty_damaged` numeric(12,2), `reason` text required. Check that both are zero or more and their sum is above zero.

Indexes: `goods_loan (due_on)` where `ISSUED`, `goods_return (goods_loan_id)`, `goods_return_line (goods_loan_line_id)`, and `ticket_id` on both papers.

**State transitions**

What people see is worked out, not stored:

| Shown | When |
|---|---|
| ยกเลิก | `CANCELLED` |
| ปิดยอดแล้ว | `WRITTEN_OFF` |
| คืนครบแล้ว | `ISSUED` and nothing is out |
| เกินกำหนด N วัน | `ISSUED`, something is out, `due_on` is before today |
| ยืมอยู่ | `ISSUED`, something is out (late loans are included) |

- `ISSUED` to `CANCELLED`: only with no active return. If there is one, the answer names it: cancel that first.
- `ISSUED` to `WRITTEN_OFF`: only while something is out.
- `WRITTEN_OFF` to `ISSUED`: the manager undoes the close with a reason, or cancels one of its returns. Both add `REOPENED` to the log.
- Goods found again after a write off: undo the close, then receive them on a ใบรับคืน against the loan. A return on a closed loan is a 409 that says so.

**Stock**

| Action | Ledger call | Request key |
|---|---|---|
| Issue ใบยืม | `post` `LOAN_OUT`, minus `qty_lent`, on `loaned_on` | `loan:{id}:issue` |
| Cancel ใบยืม | `reverse` of its event | `loan:{id}:cancel` |
| Issue ใบรับคืน from a loan | `post` `LOAN_RETURN`, plus `qty_good`, on `returned_on` | `return:{id}:issue` |
| Issue ใบรับคืน with no loan | `post` `RETURN`, plus `qty_good`, with a reason | `return:{id}:issue` |
| Cancel ใบรับคืน | `reverse` of its event | `return:{id}:cancel` |
| Extend, write off | none | |

- `source_type` is `LOAN` or `RETURN`, `source_id` the paper's id. Lines of the same model are added up first, because the ledger takes one line per model and place in an event.
- Typed items and damaged pieces are left out. With nothing left to post there is no event, and a cancel then reverses nothing.
- Everything runs in one transaction. Lock the `goods_loan` row first (`SELECT ... FOR UPDATE`), then let the ledger lock the models. Return, extend, write off, its undo and both cancels all take the loan lock first, in that order.
- A return and a cancel must work even when the model or place was archived while the goods were out. Spec 0031 refuses archived rows today, so it needs one change: `LOAN_RETURN` and `reverse` accept them (see Follow-up).
- A place marked negative in the ledger's answer comes back as a warning, never an error.

**API surface** (all under `/api`; "manager" is `WarehouseStaff.isPlanner`)

| Endpoint | Method | Key inputs | Key outputs | Auth | Key errors |
|---|---|---|---|---|---|
| `/goods-loans` | GET | `view` (`out`, `overdue`, `all`), `q`, `ticketId`, `from`, `to`, `page`, `size` (max 100) | page of rows with lent, returned, out, due, days late; true total; counts for ยืมอยู่ and เกินกำหนดคืน | readers | 403 |
| `/goods-loans/{id}` | GET | | the paper, lines with lent, returned, closed and out, its returns, its history | readers | 403, 404 |
| `/goods-loans` | POST | `clientKey`, borrower, holder, `ticketId?`, place, dates, lines | the loan, `warnings[]` | manager | 400, 403, 409 |
| `/goods-loans/{id}/extend` | POST | `dueOn`, `reason` | the loan | manager | 400, 409 |
| `/goods-loans/{id}/write-off` | POST | `kind`, `reason`, `expectedOut` | the loan | manager | 400, 409 when what is out has changed |
| `/goods-loans/{id}/undo-write-off` | POST | `reason` | the loan | manager | 400, 409 when not closed |
| `/goods-loans/{id}/cancel` | POST | `reason` | the loan | manager | 400, 409 |
| `/goods-loans/{id}/file` | GET | `format` (`pdf`, `xlsx`) | the file | readers | 403, 404 |
| `/goods-returns` | GET | `q`, `loanId`, `ticketId`, `from`, `to`, `page`, `size` | page of rows with good, damaged, source, status | readers | 403 |
| `/goods-returns/{id}` | GET | | the paper and lines; for the manager also what each model has at the place now | readers | 403, 404 |
| `/goods-returns` | POST | `clientKey`, `source`, `loanId?`, `ticketId?`, place, date, lines | the return, the loan's new state, `warnings[]` | manager | 400, 403, 409 when more than is out |
| `/goods-returns/{id}/cancel` | POST | `reason` | the return, `warnings[]` | manager | 400, 409 |
| `/goods-returns/{id}/file` | GET | `format` | the file | readers | 403, 404 |
| `/goods-loans/pickers/jobs` | GET | `q`, `use` (`loan`, `return`) | up to 30 งาน with customer, code, QT, project, contact | manager | 403 |
| `/goods-loans/pickers/borrowers` | GET | `q` | active employees: id, name, phone, nothing else | manager | 403 |
| `/goods-loans/pickers/places` | GET | | active places of kind `WAREHOUSE` or `SHOWROOM`, by `sort_order` | manager | 403 |
| `/goods-loans/pickers/models` | GET | `q`, `placeId` | up to 30 stock models with the quantity at that place | manager | 403 |
| `/goods-loans/next-number` | GET, PUT | `prefix`, `next` | the next number this month | manager | 409 when not higher |

**Retries.** The service looks up `clientKey` before any other check. Found with the same `request_hash`: return the first paper as it is now, with warnings worked out again from the ledger. Found with another hash: 409. If two requests race, the one that hits the unique constraint rolls back, reads the winner and answers the same way, never a 500.

**Lists**
- Loans: `q` looks in the number, borrower, holder, งาน code, item code and description. `from` and `to` cut on `loaned_on`. `out` and `overdue` sort by `due_on`, oldest first. `all` includes cancelled and closed loans and sorts by number, newest first.
- Returns: `q` looks in the number, loan number, customer, งาน code, item code and description. `from` and `to` cut on `returned_on`. Newest number first, cancelled included.
- The two counts cover everything the reader may see. They ignore `q` and the dates, so a chip always tells the whole truth.

**Value sourcing**

| Action | Value | Source |
|---|---|---|
| Any | today | `Asia/Bangkok` clock on the server |
| Issue | number | counter for the prefix and the month of issue, one atomic upsert |
| Issue | due date | the form; starts at `loaned_on` + 7. Must be from `loaned_on` to `loaned_on` + 7 |
| Issue | customer, code, address, contact, QT, project | the งาน: its customer (`customer_code` may be empty), first contact, newest issued quotation, project. All editable |
| Issue, no งาน | customer, code, address, contact, QT, reference | typed. No customer search in this version. `INTERNAL` needs no name |
| Issue | shop | typed name, not a `SHOP` place. A loan does not move goods to a shop's stock |
| Issue | quantity asked (ขอยืม) | typed. ให้ยืม starts equal to it and may be lower |
| Issue form | warehouse | the first active place by `sort_order`, changeable |
| Issue | borrower phone | `hr.employee.phone`, editable, may be empty |
| Issue | item code, description | `stock_model` code, name and size label, editable description. Typed for an item not in stock |
| Issue | price | typed by the manager, before VAT, empty at first. All lines or none |
| Issue | amounts | `unit_price` × `qty_lent`, 2 decimals `HALF_UP` per line, summed; VAT 7% of the sum, rounded once |
| Issue form | in the warehouse | `stock_on_hand` for the model and place |
| Issue form | ขายได้ | feature 55. Not shown until that is built |
| Issue form | short stock warning | quantity lent is more than the quantity at the place |
| List, page | returned | sum of `qty_good` + `qty_damaged` over returns that are not cancelled |
| List, page | out | `qty_lent` minus returned; 0 once written off or cancelled |
| List | days late | today minus `due_on` |
| Page | history | the paper's own issue and cancel fields, its returns, and `goods_loan_log`, newest first |
| Return form | starting numbers | สภาพดี = what is out, ชำรุด = 0, reason = คืนของที่ยืม |
| Return from a loan | place | the loan's place, changeable |
| Return from a loan | งาน, customer, code, address, contact | copied from the loan by the server. For `INTERNAL` the name is the loan's `holder_name` and may be empty |
| Return from a loan | item code, description, model | copied from the loan line by the server. A line of another loan is a 400 |
| Return, customer | งาน, customer, code, address, contact | from the งาน picked, or typed. A customer name is required |
| Return | `returned_by_name` (ผู้ส่งคืน) | typed for a customer. For a loan it starts as the borrower |
| Page | closed pieces | per line, `qty_lent` minus returned while `WRITTEN_OFF`, so lent = returned + closed + out |
| Cancel return | short stock warning | what the model has at the place now is less than the good pieces to take off |
| Return, no loan | ledger reason | the source's name, the paper's note, then the line reasons |
| Print, กองคืน | customer | `ลูกค้าทั่วไป` when none was given |
| Print, return | damaged pieces | their own line, with ชำรุด in หมายเหตุ |
| Print, loan return | หมายเหตุ | `อ้างอิงใบยืม` and the GB number, then the note |

**Rules on input**
- Quantities at most 99,999.99 with 2 decimals. Prices as in spec 0027.
- Every reason has at least 5 characters, except a line's เนื่องจาก, which only must not be empty.
- An extension is later than the current due date, not before today, and at most today + 7.
- The job picker offers any งาน that is not cancelled. For a loan it also leaves out lost ones.

**Print**

| Box | ใบยืม | ใบรับคืน |
|---|---|---|
| Number, date | `doc_number`, `loaned_on` | `doc_number`, `returned_on` |
| รหัสลูกค้า, ชื่อลูกค้า, ที่อยู่ | frozen fields; `INTERNAL` prints `ใช้ภายใน` as the name when empty | frozen fields |
| ผู้ติดต่อ | `contact_name` | `returned_by_name`, else `contact_name` |
| พนักงานผู้ยืม, โทร | `borrower_name`, `borrower_phone` | not on the form |
| QT. No., เลขที่อ้างอิง | `qt_number`, `reference` | not on the form |
| เงื่อนไขการยืม | the three fixed lines on DD12, which name 7 days and no date | not on the form |
| Lines | code, description, `qty_requested`, `qty_lent`, price, amount, note | code, description, quantity, reason, ชำรุด when damaged |
| Totals | net, VAT, total | number of pieces |
| หมายเหตุ | `note` | loan reference, then `note` |
| Signatures | three empty boxes, no printed names | two empty boxes, no printed names |

- Both forms are our own layout as on DD12, made by the same document code path as ใบจ่าย, as PDF and Excel. The paper keeps the Gregorian year on purpose, as ใบจ่าย does.
- The date on the paper is `loaned_on` or `returned_on`. The number's month is the month of issue.
- An extension does not change the paper. A cancelled paper is marked ยกเลิก.

**Screens** (DD8 and DD9 are the source)
- ส่งของออก: document type chips gain ใบยืมสินค้า and ใบรับคืนสินค้า. The view chips gain ยืมอยู่ and เกินกำหนดคืน with counts. The oldest due date is on top.
- Every confirm step shows the box ระบบจะทำต่อเอง with the exact models and pieces that will move. The issue button itself moves the stock, with no extra question.
- Phone and desktop have the same actions. Opening รับคืน from a loan fills everything in, so a full return is two taps.

**Key invariants**
- For every loan line, returned is never more than lent.
- For every active paper, its ledger event equals its good stock pieces, with the right sign.
- A cancelled paper has a reversed event, or never had one.
- A number is used once.
- Nothing here writes to a delivery, invoice, payment, commission, stage or credit note.

**Security model** (checked in the service, never only on the screen)

| Right | Who |
|---|---|
| Issue, extend, write off, cancel, pickers, next number | the warehouse manager, `WarehouseStaff.isPlanner` |
| Read every paper | warehouse staff, and whoever passes `DeliveryRequestService.readsEveryRound` |
| Read some papers | role `sales`: papers of a งาน they own or keyed (`DealOwnership`), and loans where they are the borrower, with the returns of those loans |
| Nothing | `import` (the ใบยืม carries selling prices, as in spec 0027), and every other role |

- One SQL condition, written once in the repository, decides which rows a reader may see. The lists, the counts, the single page and the file all use it, so a paper that opens is also listed. Do not call `requireDealReadAccess`: it refuses `account`, who must read these papers.
- Accounting does not open the งาน through the ticket page but through the finance page of the งาน. The ใบรับคืน number (AC-8) must show there too.
- Extending to loans what spec 0027 allows for ใบจ่าย: selling prices only. Cost, margin and commission are never selected.
- The borrower picker returns a name and phone and no other employee data.
- A borrower whose role has no ส่งของออก screen cannot see the loan in the portal. The manager gives them the paper.
- Every write keeps who and when.

**Configuration required**: none.

**Critical test scenarios** (made up data)
- Lend 8, return 5, then 3: stock goes down 8 and back up 8, and the loan closes by itself, verifies **AC-2**, **AC-3**, **AC-5**
- Return 9 of 10 with 1 damaged: 1 is still out and stock rises by 8, verifies **AC-5**, **AC-6**
- Two returns of the last piece at once: one is saved, the other gets 409, verifies **AC-5**
- The same `clientKey` twice: one paper, one ledger event, verifies **AC-14**
- The ledger refuses a line: no paper is left behind, verifies **AC-2**
- Lend more than the place holds: saved, with a warning, verifies **AC-13**
- Cancel a return on a written off loan: the loan is open again and the log says so, verifies **AC-10**, **AC-12**
- Close a loan with no returns, undo it, then receive the goods: stock rises once, verifies **AC-10**
- A full return is saved, the answer is lost and the form sends again: the same paper comes back, not an error, verifies **AC-14**
- Archive a model while it is out, then return it: accepted, verifies **AC-5**
- Accounting sees the number of a customer return on the finance page of the งาน, verifies **AC-8**
- Cancel a loan that has a return: 409. Cancel the return, then the loan: stock is as before both, verifies **AC-11**, **AC-12**
- Due date today is not late, tomorrow it is, by Bangkok time, verifies **AC-3**
- A return of only damaged pieces and a loan of only typed items make no ledger event and can be cancelled, verifies **AC-6**, **AC-17**
- A rep reads their own งาน and own loans, not another rep's; `import` gets 403; warehouse staff who are not the manager cannot write, verifies **AC-15**

## Build plan

Tracer Bullet: one loan out and back first, then the parts around it. It needs `StockLedger.post` and `reverse` from spec 0031 (its milestones 1 and 2) on `develop`. The real opening numbers (its milestone 4) are needed before this goes live, not before it is built.

**Milestone 1: lend goods and see that they are out (feature 57)**
1. Migration for the whole model above, satisfies **AC-1**, **AC-5**, **AC-9**
2. `GoodsLoanService.issue` with number, `clientKey`, validation and `LOAN_OUT`, satisfies **AC-1**, **AC-2**, **AC-13**, **AC-14**, **AC-17**
3. List with counts, the loan's page, the read rules and the pickers, satisfies **AC-3**, **AC-4**, **AC-15**
4. `hrApi.js`, `mockApi.js`, digests, demo data, satisfies **AC-1**, **AC-15**
5. The chips, the issue form and the loan page on ส่งของออก, phone and desktop, satisfies **AC-1**, **AC-3**, **AC-4**, **AC-13**

**Milestone 2: the ใบยืม is complete (feature 57)**
6. PDF and Excel for F-WH-012(1), satisfies **AC-16**
7. Extend, write off with its undo, and cancel, with history, satisfies **AC-9**, **AC-10**, **AC-11**

**Milestone 3: goods come back on a loan (feature 58)**
8. `GoodsReturnService.issue` for `LOAN`, with the lock and `LOAN_RETURN`, satisfies **AC-5**, **AC-6**, **AC-14**
9. The return form from a loan, and the list of ใบรับคืน, satisfies **AC-5**, **AC-6**
10. Cancel a return, with reopening, satisfies **AC-12**, **AC-13**

**Milestone 4: returns with no loan, and the paper (feature 58)**
11. `PILE` and `CUSTOMER` returns with `RETURN`, satisfies **AC-7**, **AC-17**
12. The return's number on the งาน page and on the finance page of the งาน, satisfies **AC-8**
13. PDF and Excel for F-WH-001(2), satisfies **AC-16**

Features 57 and 58 go live together, so that no loan can be issued that cannot be returned.

## Consequences

**Positive**:
- One list says what is out, with whom, and since when. Stock agrees with it.
- A mistake can always be undone: cancel the return, then the loan.

**Negative / tradeoffs**:
- Stock may go below zero, by ruling. The warning is the only guard.
- Damaged pieces leave the stock for good and are only visible on the ใบรับคืน. There is no count of damaged goods.
- If the customer buys goods that are out on loan, the stock was already cut. A later delivery record of the same goods could cut it twice (see Follow-up).
- Only the manager can write, so loans wait when the manager is away. That is the same limit as ใบจ่าย.

**Neutral**:
- Condition 2 on the paper says lost goods are charged at their value. The portal does not charge anyone.
- Rolling the backend back below this version leaves the tables unused. Loans issued by then stay in the ledger as movements.

## Follow-up

- [ ] Compare the two print forms with the warehouse's real samples before milestone 2 ends. The samples are no longer on the PC, so DD12 rests on measurements taken from them earlier. Never commit them
- [ ] Feature 60 (delivery cuts stock) must not cut goods again that were closed as ลูกค้าซื้อไว้. Decide there how it finds them
- [ ] Feature 61 (รายการปรับ): leave ยืม out, and decide whether คืน stays on SK20. It writes the same `RETURN` movement as a ใบรับคืน with no loan, so one return could be keyed twice
- [ ] SB02 and PRD 1 give the ยืม adjustment to Sales Support. Rulings 1 and 12 replace that; correct SB02
- [ ] Spec 0031 must let `LOAN_RETURN` and `reverse` accept an archived model or place. Told to the ledger session in the shared notes
- [ ] The line on the งาน page that shows a ใบรับคืน has no board yet. Draw it before task 12
- [ ] Not in this feature: a bell to the borrower before and after the due date. Ask the owner once the list is in use
