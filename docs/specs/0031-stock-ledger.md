# 0031. Stock ledger and opening stock from Excel

**Date**: 2026-12-24
**Status**: In Progress

## Summary

The portal starts keeping stock. Every change is written once as a ledger row (a line that is never edited or deleted), and the quantity at each place is always the sum of those rows. The first numbers come from the Stock Excel, loaded once by the admin through a Claude session after the owner has seen a preview. Loans, deliveries, receipts, adjustments and counts will all write through the same door.

## Context

> ⚠️ Premise note: loading stock without the reservations that sit in the same Excel would show goods as free to sell that are already promised. The stock may be loaded and checked early, but ขายได้ must not be shown to sales until feature 55 has moved the old reservations.

Stock lives in one Excel file that one person can edit. The code holds no stock: `StockReservationRequest` is a number sales declare. The ruling against a ledger was reversed on 2026-12-24.

Several later features (53 to 64) change stock for different reasons, some at the same moment. The data model is the costly part to get wrong, so it must carry all of them without a breaking migration.

The price catalogue cannot be the list of stock models. Each price import writes new `product_prices` rows with new ids and archives the old version. A code is also not unique there: the unique key is version, code, grade, size and surface.

> ⚠️ The Excel and the boards use the same words for two different numbers. In the Excel, Stock ปัจจุบัน is what stands at the places **minus** what is reserved. On the boards and in PRD 1, Stock ปัจจุบัน is what really stands there, before reservations. The ledger holds the second one. If the load took the Excel's column, feature 55 would take every reservation off twice.

**Sources**: `docs/scope/stock.md`; the Stock Excel dated 2026-11-15, read in place on 2026-12-24 (real data, kept out of this repository); boards SB01, SB02, SK02, SK17, SK19, SK20, SK21; "PRD 1 ระบบจองสต็อก" of 11 Dec 2569 (kept by the owner, not in this repository); owner answers of 2026-12-24.

**Owner rulings, 2026-12-24, in this design session**:
1. The admin loads the opening stock directly through a Claude session. There is no import screen and Sales Support uploads nothing. This replaces "Sales Support can load" in the scope, and agrees with PRD 1 section A.
2. When goods leave and the portal shows less than that, always allow it and flag it. A place may go below zero.
3. The owner supplied the Stock Excel, and the load follows its real layout.
4. On the points left open by the file, the owner said to follow our convention. Read here as: PRD 1 and the boards decide where they give an answer. That settles these:
   - Shades and lots are added into one model (PRD 1, C13; lots are PRD 2).
   - Goods at every place count in Stock ปัจจุบัน, and ขายได้ is that minus จอง (PRD 1, the numbers table). So sample stock and showroom pieces count too, as they do in the Excel today.
   - A shop's sale never exceeds what the shop holds (PRD 1 and SK21). Ruling 2 is about goods leaving our own places.
5. For the last two points the owner said to go with the recommendation of this design:
   - Stock in a column whose heading does not name a place goes to a place called ยังไม่ระบุที่เก็บ. It counts in the totals, and a transfer or a count moves it to its real place.
   - The 4 shop sheets are loaded as goods in our own warehouses, as their columns say. Their rows show goods received on the shop's invoice and issued to our customers, so they look like goods bought from the shop, not left with it. This differs from PRD 1 (A5).

## Requirements

**User stories**:
- As a sales rep, I want one trusted number per model and place, so that I do not ask on LINE.
- As the admin, I want to see what a load will change before it is saved, so that a bad file does no harm.
- As the builder of a later feature, I want one way to move stock, so that no feature invents its own.

**Acceptance criteria**:
- **AC-1**: For every model and place, the quantity shown equals the sum of its ledger rows. No other stored quantity exists.
- **AC-2**: Every change records its type, business date, time saved, employee, reason, and source document when there is one.
- **AC-3**: Ledger rows cannot be updated or deleted, not even by SQL from the application. A mistake is undone by a reversing event, once only.
- **AC-4**: Sending the same change twice moves stock once. The same key with different content is refused with 409.
- **AC-5**: A move between places writes two rows in one event and leaves the model's total the same.
- **AC-6**: Goods may leave a place that shows less than that. The event is saved, the place shows its negative number, and the model carries the flag ยอดติดลบ until no place is below zero.
- **AC-7**: Two changes to the same model at the same moment are both kept, and neither reads a stale quantity.
- **AC-8**: Quantities are shown in แผ่น, with ตร.ม. and กล่อง from the model's own rates. A missing rate shows no converted number, never a guess.
- **AC-9**: The load's preview writes nothing and lists per sheet: models tied to the catalogue, models without a tie, rows added together, rows it cannot read, and the total per place against the Excel.
- **AC-10**: Confirming writes everything or nothing. If the database has changed since the preview so that the result would differ, it stops and writes nothing.
- **AC-11**: Loading the same file again writes no row. Loading a corrected file writes only the difference, and skips and reports any model that has already moved for another reason.
- **AC-12**: Every loaded model is marked ยังไม่นับ until a count (feature 63) sets its count date.
- **AC-13**: The seven roles of SB02 can read stock. `hr`, `qc` and `employee` get 403. No response holds a cost or price.
- **AC-14**: A new price import does not break the tie between a stock model and the catalogue.
- **AC-15**: The opening quantity comes from the place columns, before reservations. The preview proves it: for each row, places minus reserved equals the Excel's own Stock ปัจจุบัน, and every row that disagrees is listed.
- **AC-16**: Goods that left can always come back. A loan return and a reversal are accepted when the model or place was archived in the meantime. An archived model with a quantity other than 0 at any place is shown again in the list, and an archived place is shown while its quantity is not 0.

## Options considered

### Option 1: Ledger only, quantity worked out on read

Events with lines. A database view sums the lines per model and place. Writers lock the model row.

**Pros**: the quantity cannot drift from the ledger; least code.
**Cons**: every list read sums the ledger, so it will need a stored balance if the ledger grows very large.

### Option 2: Ledger plus a stored balance

A balance row per model and place, updated in the same transaction.

**Pros**: fast reads at any size.
**Cons**: two truths to keep equal, plus a check and a repair job.

### Option 3: A quantity column with a change log

**Pros**: simplest to read.
**Cons**: the log explains the number but does not make it. One missed log line and nobody can prove the stock.

## Decision

**Chosen option**: Option 1: ledger only, quantity worked out on read.

Everything that moves stock goes through one service, `StockLedger`, in a new package `hr/stock`. All readers use the view, so a stored balance could be put behind it later without changing them.

## Rationale

The Excel holds roughly ten times the 1,300 models the boards show, and many have no stock. At a few hundred ledger lines a day, summing with an index stays quick for years, so a second copy of the number buys nothing today and adds a way to be wrong.

A stock model gets its own table because catalogue rows are replaced at each price import, and because PRD 1 (A3) wants models that have no price. The tie is by the catalogue's natural key, not by `price_id`.

A reservation is a promise, not a movement. If it were a ledger row, the sum would no longer be what stands in the warehouse. So it has its own table (feature 55).

The load is a tool, not a screen, by the owner's ruling. It is not a runner inside the backend, because starting a second backend against production would also start its scheduled jobs and mail.

## Feature design

**Data model sketch** (schema `sales`; one migration, next free number on `origin/develop` at build time):

`stock_model`, one row per รุ่น

| Column | Type | Notes |
|---|---|---|
| `stock_model_id` | bigserial | primary key |
| `brand` | text, required | given per sheet in the mapping file |
| `code` | text, required, default `''` | as the Excel writes it, trimmed. Empty when the Excel has none |
| `size_label` | text, required, default `''` | for example `60x120` |
| `grade`, `surface` | text, required, default `''` | the Excel has neither. Set only to keep apart two goods that share a code and size |
| `name` | text, required | must not be empty when `code` is empty |
| `collection`, `color`, `look` | text, nullable | for search and filters. Not in the Excel, filled from the matched catalogue row |
| `pcs_per_sqm` | numeric(12,6), nullable, > 0 | แผ่น per ตร.ม. |
| `pcs_per_box` | numeric(10,2), nullable, > 0 | แผ่น per กล่อง |
| `catalog_factory_id` | FK `price_catalog.factories`, nullable | with the next line, the catalogue key |
| `catalog_code`, `catalog_grade`, `catalog_size_raw`, `catalog_surface` | text, nullable | copied from the matched catalogue row |
| `counted_at`, `counted_by` | nullable | null means ยังไม่นับ; written by feature 63 |
| `created_by`, `created_at`, `archived_at` | | `archived_at` hides a model only while every place is 0 (AC-16) |

Two unique indexes, both on upper cased and trimmed text. With a code: (`brand`, `code`, `size_label`, `grade`, `surface`). With no code: (`brand`, `name`, `size_label`, `grade`, `surface`). The catalogue key is unique where it is set.

`stock_place`: `stock_place_id`, `kind` (`WAREHOUSE`, `PORT`, `SHOP`, `SHOWROOM`), `name` (unique), `sort_order`, `archived_at`. The migration seeds no place. The load creates them, so no real shop name enters this repository.

`stock_event`, one per thing that happened

| Column | Type | Notes |
|---|---|---|
| `stock_event_id` | bigserial | primary key |
| `type` | text, required, checked | see the types below |
| `occurred_on` | date, required | Bangkok business date, not in the future |
| `reason` | text, nullable | required by the types marked below |
| `source_type`, `source_id` | text, bigint, nullable | for example `LOAN`, 12. Both or neither |
| `request_key` | text, required, unique | makes a retry safe |
| `reverses_event_id` | FK `stock_event`, nullable, unique | set only on `REVERSAL` |
| `created_by`, `created_at` | required | FK `hr.employee`, and the time saved |

`stock_movement`, the ledger rows: `stock_movement_id`, `stock_event_id` (FK), `stock_model_id` (FK), `stock_place_id` (FK), `qty_delta` numeric(14,2) not zero. Unique (event, model, place). Index (model, place) that includes `qty_delta`.

View `stock_on_hand`: model, place, `sum(qty_delta)`. A place with no row reads as 0.

A trigger on `stock_event` and `stock_movement` refuses UPDATE and DELETE.

**Event types** (all allowed by the check from the first migration):

| Type | Written by | Sign | Reason |
|---|---|---|---|
| `OPENING` | this feature | either | file name |
| `RECEIPT` | 59 | plus | |
| `RECEIPT_CORRECTION` | 59 | either | required |
| `DELIVERY` | 60 | minus | |
| `LOAN_OUT` | 57 | minus | |
| `LOAN_RETURN` | 58, against a loan | plus | |
| `RETURN` | 58 with no loan, 61 | plus | required |
| `TRANSFER` | 61 | two places, sum 0 per model | required |
| `BREAKAGE`, `SAMPLE_CUT`, `SHOWROOM` | 61 | minus | required |
| `CONSIGN_SALE` | 62 | minus, at a `SHOP` | |
| `COUNT` | 63 | either | |
| `REVERSAL` | any owner of the first event | exact opposite | required |

There is no type for a reservation. When a delivery closes a reservation, feature 55's table points at the `stock_event_id`.

**State transitions**: an event is saved, and may be reversed once. A reversal cannot itself be reversed; write a new event.

**How another feature writes a movement** (the contract for specs 0032 and later):

```java
// Must run inside the caller's own transaction (Propagation.MANDATORY).
PostedEvent post(StockEventCommand command);
PostedEvent reverse(long stockEventId, String reason, String requestKey, long actorId);

record StockEventCommand(StockEventType type, LocalDate occurredOn, String reason,
    String sourceType, Long sourceId, String requestKey, long actorId, List<Line> lines) {}
record Line(long stockModelId, long stockPlaceId, BigDecimal qtyDelta) {}
record PostedEvent(long stockEventId, List<Result> results) {}
record Result(long stockModelId, long stockPlaceId, BigDecimal onHandAfter, boolean negative) {}
```

- The caller checks the right to act. `StockLedger` checks the type's sign, the reason, that the model and place exist, and two decimals at most. An archived model or place is refused, except by `LOAN_RETURN` and `reverse`: the last pieces of a model can be out on loan while it shows no stock and gets archived, and they must be able to come back (AC-16, needed by spec 0032).
- Coming back does not clear `archived_at`. The reads decide what is hidden: archived and 0 at every place.
- The caller names a steady `request_key`, for example `loan:12:issue` or `loan:12:cancel`. It keeps the returned `stock_event_id` on its own row.
- `post` locks the `stock_model` rows in id order (`SELECT ... FOR UPDATE`), then writes, then reads the quantities. Feature 55 takes the same lock before it reserves.
- A key already used: same type and lines return the first result, anything else is 409.
- A negative result is not an error. The caller shows a short warning with `onHandAfter`.

**Units**: the ledger keeps แผ่น only, with up to 2 decimals because delivery quantities already have 2. ตร.ม. = แผ่น ÷ `pcs_per_sqm`, 1 decimal. กล่อง = แผ่น ÷ `pcs_per_box`, whole. Both `BigDecimal`, `HALF_UP`, rounded once and only for display, which reproduces the boards (320 at 2.78 is 115.1; 18 at 4 is 5). Totals add แผ่น first, then convert. The rates come from the Excel. A rate missing there is filled from the matched catalogue row (`1 ÷ sqm_per_piece`, `pcs_per_box`), and the preview says so.

**Tie to the catalogue**: the current price row is the one in the factory's `ACTIVE` version with the same code, grade, size and surface. A งาน line reaches its stock model through `ticket_item.catalog_price_id`, whose row keeps those fields even when archived. A model with no catalogue key is allowed.

**Opening load** (`ops/stock-load/`, a Python script with two steps, run by the admin's Claude session):

1. **Preview**. Reads the Excel and a read only export of the catalogue, models, places and quantities. Writes a report and a load file to a folder outside the repository.
2. **Confirm**. After the owner approves that exact report, the load file runs on the server as one transaction. It takes an advisory lock, works out the differences again, compares them with the preview's totals, and stops if they differ (AC-10).

Rules:
- The target per model and place is the sum of that place's column over the model's rows (see the layout below). The row written is the target minus the model's existing `OPENING` rows at that place. Zero writes nothing.
- A model that has any event other than `OPENING` is skipped and reported. After go live, corrections are adjustments or counts (PRD 1, A7).
- A model found in an earlier load but missing from the new file is reported and left alone.
- Tying to the catalogue: inside the brand's factory, compare the code as written, then without the 4 digit prefix on either side. If more than one row fits, size decides. If that still leaves two, the model gets no tie and is listed. Never a guess.
- A code in the Excel but not in the catalogue becomes a model with no catalogue key (PRD 1, A3). A missing tie never blocks the load.
- Any unreadable row blocks confirm until it is fixed in the Excel or answered in the **decisions file**. That file holds the admin's answers: rows to skip, rows to keep apart, a rate to use, a catalogue row to tie.
- One `OPENING` event per run, `request_key` = `opening:` plus the SHA-256 of the Excel, the mapping file and the decisions file. `created_by` is the admin's employee id, given on the command line.
- The reservation columns are counted in the report, not saved. Feature 55 loads them from the same file.
- After confirm, the script compares the Excel with the database again per sheet.

**The Excel layout** (read from the real file; described by meaning only, every example is made up):

One workbook, 32 sheets, all visible: 28 brand sheets and 4 shop sheets. Row 1 is the heading and data starts at row 2. Columns stand in different positions on each sheet, so a column is found by its heading and its order, never by its letter. The order is the same everywhere:

| Order | Meaning | What to know | Use |
|---|---|---|---|
| 1 | Code | Heading is empty or รหัส. Some sheets have it one column later, one sheet has none. Some cells are empty | identity |
| 2 | Name | The heading is the brand with its 4 digit account numbers, sometimes several. The cell often ends with a shade or lot mark, for example `SAMPLE STONE GREY #A12` | name |
| 3 | Size | text, `60x120` | identity |
| 4 | Reservations, none to about 100 columns | one column per reservation, the heading holds the IR, customer and rep | feature 55 |
| 5 | ยอดรวมจอง | sum of the reservations | the check |
| 6 | Places, 1 to 7 columns | one column per place, แผ่น | **the opening quantity** |
| 7 | Stock ปัจจุบัน | places minus ยอดรวมจอง, may be negative | the check, never loaded |
| 8 | Goods on order | heading holds an order or invoice number | not loaded, feature 59 |
| 9 | Free after arrival | formula | not loaded |
| 10 | Pcs/sqm (or แผ่น/ตร.ม.), sqm, Pcs/Box, box/pallet | Pcs/Box is missing on about a third of the rows with stock | the two rates |
| 11 | Received, returned, moved, broken, cut, lent, issued | free text with document numbers | not loaded, it is history |

Reading rules:
- **Mapping file**: one entry per sheet gives the brand, the factory, and for each place heading its `stock_place`. It holds real names, so it stays outside this repository with the Excel. The repository holds only a made up sample. A sheet or a place heading that is not in it blocks confirm. A few needed columns have no heading at all, so the entry names those by their position between two known headings.
- **Places**: one place is spelled many ways and can fill two columns of the same sheet. Columns mapped to the same place are added. Two headings are the same place only when a heading in the file names both. Otherwise they stay two places. A place whose columns are all empty is not created. A stock column whose heading names no place maps to ยังไม่ระบุที่เก็บ, and the preview gives its total on a line of its own.
- **One model** is one brand, code and size. Rows that share them differ by shade or lot, so their quantities are added, since PRD 1 leaves lots for PRD 2. The model keeps the name shared by its rows, without the shade mark. Rows with no code follow the same rule: they are one model when brand, size and name match once a shade mark that ends the name (`#` and one word) is left out. That mark is left out even on a single row, so a corrected Excel finds the same model. A `#` with more words after it stays in the name, because it may be another product. The preview lists every group with the original names, those with stock first, and the admin may keep rows apart.
- **No code**: brand, name (without a shade mark that ends it) and size identify the model.
- **Size** is compared without spaces or case, and `×` and `*` count as `x`. An empty size is allowed and listed.
- **Rows with no stock** still become models, with no ledger row, so that later receipts have something to point at.
- **The last row** with neither code nor name is the sheet's total. It is not loaded, only compared. Any other row like that with a quantity is unreadable.
- **Quantities** are read as saved values. The place columns are added by the script, because a few sheets have a wrong or missing formula in Stock ปัจจุบัน. An empty cell is 0. Text or an error value in a place cell is unreadable. More than 2 decimals is unreadable. A negative place is loaded as it is and flagged.
- **Rates**: if a model's rows disagree, the rate is left empty and listed until the decisions file picks one. A Pcs/sqm more than 5 percent away from the size is kept, with a warning.
- **The 4 shop sheets** are read like any other sheet. The shop's name is the brand, with no factory, and the quantity goes to the warehouse in the heading. No `SHOP` place gets an opening quantity. A shop starts at 0 and is filled by a transfer.

**API surface**:

| Endpoint | Method | Key inputs | Key outputs | Auth | Key errors |
|---|---|---|---|---|---|
| `/api/stock/models` | GET | `q`, `page`, `size` (max 50) | page of models: identity, `onHand`, `onHandSqm`, `onHandBoxes`, `counted`, `negative`, `lastChangedAt`; true total | SB02 readers | 401, 403 |
| `/api/stock/models/{id}` | GET | | the same, plus `places[]` (name, kind, qty) and the two rates | SB02 readers | 403, 404 |
| `/api/stock/models/{id}/movements` | GET | `page`, `size` (max 50) | newest first: type, place, change, quantity after, date, time, who, reason, source | SB02 readers | 403, 404 |

There is no write endpoint in this feature. Feature 54 adds filters and sorting to the first one.

**Value sourcing**:

| Action | Value | Source |
|---|---|---|
| List, detail | Stock ปัจจุบัน | sum over `stock_on_hand` for the model |
| List, detail | ตร.ม., กล่อง | `onHand` and the model's two rates |
| List | ยังไม่นับ | `counted_at` is null; the page tag shows while any listed model has it |
| List | ยอดติดลบ | any place of the model below 0 |
| Detail | เปลี่ยนล่าสุด | newest `stock_event.created_at` of the model |
| History | quantity after | running sum per model and place, in `stock_movement_id` order |
| History | who | `hr.employee` name of `created_by` |
| Post | today | `Asia/Bangkok` clock on the server |
| Load | target quantities | the place columns, by the mapping file |
| Load | rates | the Excel, then the decisions file, then the catalogue |
| Load | brand, factory, places | the mapping file |
| Load | collection, color, look | the matched catalogue row, else empty |
| Load | who | employee id given by the admin |

**Key invariants**:
- On hand is the sum of the ledger, by construction.
- A `TRANSFER` adds up to 0 for each model.
- A reversal's lines are the exact opposite of the first event's lines.
- `stock_model_id` never changes. Codes and rates may be corrected.
- Changing a rate changes what is shown, never the แผ่น.

**Security model**: a new `StockAccess` policy in `hr/auth`, checked in the service.

| Right on SB02 | Who in code | Built in |
|---|---|---|
| ดูสต็อก (B9) | `sales`, `sales_manager`, `import`, `warehouse`, `account`, `ceo` | this feature |
| Sales Support rights (D4, D5, D8, D7) | role `sales` with the `MANAGE_ALL_SALES_DOCUMENTS` grant, as `CommissionRepository.isSalesSupport` | the check here, its use in 59, 61, 62, 64 |
| บันทึกส่งมอบ (C10) | the existing delivery rule, the warehouse manager | 60 |
| Loans | the warehouse manager (scope ruling) | 57, 58 |
| Opening load | the admin, on the server, after the owner approves the preview | this feature |

The history shows staff names to all readers. PRD 1 already shows every adjustment to the whole company in การจองล่าสุด. Cost and price are never selected by these queries.

**Critical test scenarios** (all data made up):
- Happy path: post an opening, a loan out and a transfer; each place equals its sum, verifies **AC-1**, **AC-5**
- Two threads post on one model at once; both rows are kept and the later result includes the earlier, verifies **AC-7**
- The same key twice moves once; different lines give 409; a second reversal is refused, verifies **AC-3**, **AC-4**
- A loan larger than the place holds is saved and flagged, verifies **AC-6**
- Lend the last pieces, archive the model and the place, then return: accepted, and the model is back in the list. The same with a reversal. A new loan of an archived model is refused, verifies **AC-16**
- Load, load again, load a corrected file, load after a loan, verifies **AC-10**, **AC-11**
- A made up workbook with moved columns, two columns for one place, a shared code with two shades, a row with no code, reservations and a total row; the opening equals the place columns, verifies **AC-9**, **AC-15**
- Import a new price version; the model still finds its price row, verifies **AC-14**
- `hr`, `qc` and `employee` get 403, verifies **AC-13**

## Build plan

Tracer Bullet: a thin thread to the screen first, then the load, then the real numbers.

**Milestone 1: one model from ledger to screen**
1. Migration: the four tables, view, indexes, checks and the trigger, satisfies **AC-1**, **AC-2**, **AC-3**, **AC-12**
2. `StockLedger.post` with locking, keys, sign rules and flags, satisfies **AC-2**, **AC-4**, **AC-5**, **AC-6**, **AC-7**
3. `StockAccess` and the three read endpoints, with unit conversion, satisfies **AC-1**, **AC-8**, **AC-13**
4. Made up demo models and places in `migration-demo-only` (production loads `migration-demo`, never this folder); `hrApi.js`, `mockApi.js`, digests, satisfies **AC-13**
5. A thin read only `/stock` page from SK01 and SK02 (list, open a row, places, ยังไม่นับ, ยอดติดลบ), not in any menu until feature 54, satisfies **AC-6**, **AC-8**, **AC-12**

**Milestone 2: safe for other features**
6. `StockLedger.reverse`, and what an archived model or place still accepts and shows, satisfies **AC-3**, **AC-16**
7. Catalogue key and the lookup from a งาน line to a stock model, satisfies **AC-14**
8. Correct the comment on `StockReservationRequest` that rules a ledger out, satisfies **AC-1**

**Milestone 3: the load, on a test database**
9. The reader, a made up sample workbook and a sample mapping file; the real mapping file is written outside the repository, satisfies **AC-9**, **AC-15**
10. Preview report, satisfies **AC-9**, **AC-15**
11. Confirm step, with lock, recheck, difference rule and check after, satisfies **AC-10**, **AC-11**, **AC-12**

**Milestone 4: the real numbers** (needs a fresh Excel)
12. Preview against production data, owner approval of that exact report, confirm, check per sheet, satisfies **AC-9**, **AC-10**, **AC-15**

## Consequences

**Positive**:
- Features 57 to 63 add a caller, not a table that holds quantities.
- Anyone can ask why a number is what it is, and get names and dates.

**Negative / tradeoffs**:
- Stock may be negative, by ruling. It never blocks the warehouse, but a wrong number can stay until someone corrects it.
- The load needs a technical person each time. That is accepted, since it is meant to run once.
- The load writes `OPENING` rows by SQL, outside `StockLedger`. The table checks protect it, and no other type may do this.
- Shades are added together, so the portal alone cannot say how many แผ่น share one shade. The Excel stays the only record of that until PRD 2.
- Until feature 55 is live, the portal shows a higher Stock ปัจจุบัน than the Excel for every reserved model. That is correct, and people must be told.
- A wrong event stays visible for ever, next to its reversal.

**Neutral**:
- Lot, shade and shelf are out (PRD 2). They would arrive as new nullable columns on `stock_movement`.
- Express still cuts its own stock at the tax invoice. The two will not agree, and PRD 1 accepts that.
- Rolling the backend back below this version leaves the tables unused and harmless.

## Follow-up

- [ ] The warehouse finds where the goods in ยังไม่ระบุที่เก็บ really stand, and Sales Support transfers them (feature 61) or a count corrects them (feature 63)
- [ ] Feature 62 finds out which goods, if any, stand at a shop today. The Excel does not say
- [ ] Feature 55 loads the old reservations before ขายได้ is shown to sales
- [ ] Feature 55 defines ขายได้ when on hand is negative. Recommended: show 0, with the ยอดติดลบ flag
- [ ] The history of a model and the ยอดติดลบ flag have no board yet; draw them before the screen part is built
