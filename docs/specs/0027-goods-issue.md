# 0027. ใบจ่ายสินค้า (goods issue paper, F-WH-012(1))

**Date**: 2026-12-16
**Status**: In Progress

## Summary

The warehouse manager issues a ใบจ่ายสินค้า: a paper that goes with the goods. It is made from a งาน (tied to that job's delivery request, filled from it, every field editable) or with no งาน (a history record only). It is **only a document**: it never changes delivered quantities, stock, stage, invoice, commission or any queue count. ใบยืมสินค้า and ใบรับคืนสินค้า are not part of this spec (spec 0026 ruling 5 still holds for them).

## Owner rulings (2026-12-16, "yes build ใบจ่าย after #141 and the alerts")

1. Only the warehouse manager issues or cancels (`WarehouseStaff.isPlanner`, checked in `GoodsIssueService`).
2. From a งาน: customer, tax ID, address, contact, QT, salesperson, invoice number if issued, ordered quantities and the **sold** prices are filled in and editable. The paper keeps its own frozen copy.
3. It may be issued before or after the invoice (the invoice box stays blank before). A request may have several; none from a request that is not sent, is returned, or is cancelled.
4. Without a งาน it is allowed: customer optional, no queue row, no delivery record, no alert.
5. จ่ายจริง starts at 0, may stay 0, never exceeds ordered. The tax ID box prints the tax ID, never the customer code.
6. กล่อง and ราคา/แพค are optional. If every ราคา/หน่วย is blank the paper prints 0.00; some filled and some blank is refused.
7. The existing ส่งของออก screen is used: the เอกสาร type filter ใบจ่ายสินค้า turns the table into the history of every ใบจ่าย (cancelled ones included).
8. PDF and Excel come from our own layout matching the printed form, form number F-WH-012(1).

## Decisions

- **Number**: `GI-YYMM-NNNN` (Gregorian year, Bangkok month), assigned by the server at issue from `sales.goods_issue_counter` with one atomic upsert, so two issuers never share a number. The run restarts each month. The counter only grows: a cancelled number is never reused. The start is settable (`PUT /api/goods-issues/next-number {next}`, manager only, only upward) so the first number of the real run is not hard-coded.
- **Cancel**: manager only, reason of at least 5 characters. The paper stays readable, marked ยกเลิก, with its number.
- **Totals**: server side, BigDecimal HALF_UP. Prices are before VAT. Each line is `ราคา/หน่วย × qty` rounded to 2 decimals, where qty is จ่ายจริง, or จำนวนสั่ง while จ่ายจริง is 0. The lines are summed, VAT is 7% of the sum rounded once, สุทธิ is the two added.
- **Money visible to the warehouse**: the warehouse may see **selling prices only on the ใบจ่าย endpoints** (`/api/goods-issues/**`, the prefill). Never factory cost, margin or commission. The import role reads none of it. Other delivery screens do not gain prices. This reverses, for these endpoints only, "the warehouse never reads prices" in specs 0002-warehouse-delivery-trips (line 16, line 71) and 0007 (ruling 5), and the "invoice total and nothing else" of spec 0023.
- **Who reads** (the backend decides): warehouse staff read all, with and without a งาน. Anyone who can already open the job (`requireDealReadAccess`) reads that job's papers, sales included, and may download them. The ones with no งาน are for warehouse staff and for whoever already sees every delivery (`readsEveryRound`). A sales rep's history list holds the papers of their own jobs. The import role is refused.
- Where an existing rule says a delivery before the invoice needs a note, it is left alone.

## API

| Method | Path | Who |
|---|---|---|
| GET | `/api/delivery-requests/{rid}/goods-issue-prefill` | manager |
| POST | `/api/goods-issues` | manager |
| GET | `/api/goods-issues?q=&status=&requestId=` | readers above |
| GET | `/api/goods-issues/{id}` | readers above |
| GET | `/api/goods-issues/{id}/file?format=pdf\|xlsx` | readers above |
| POST | `/api/goods-issues/{id}/cancel` | manager |
| GET / PUT | `/api/goods-issues/next-number` | manager |

Migration `V288__goods_issue.sql`: `sales.goods_issue`, `sales.goods_issue_line`, `sales.goods_issue_counter`.

## Left out

ใบยืมสินค้า (GB) and ใบรับคืนสินค้า (GT). An alert or email for a new ใบจ่าย. Any effect on stock.

## Rulings after review (2026-12-16)

- **The paper keeps the Gregorian year (dd/MM/yyyy).** On the printed ใบจ่าย, the PDF and the Excel file the date is written with the Gregorian year, because the paper follows the real sample the warehouse uses. This is deliberate; do not "fix" it to the Buddhist era. Dates on portal screens (the form, the history, the filters) stay Buddhist era as everywhere else. The number's YYMM is Gregorian too.
- **The job picker has its own query** (`GET /api/goods-issues/jobs?q=`), independent of the desk's page, view, dates and search. It finds any sent request (SENT, FORWARDED, INVOICED) that is not cancelled, delivered ones included, by customer, job code, invoice number or project. DRAFT, RETURNED and cancelled requests are never offered, here or in the row menu (the same rule as the server's `usableJob`).
- **Limits.** Quantities and boxes at most 99,999.99 with 2 decimals; unit price at most 999,999.9999 with 4 decimals; pack price 2 decimals; a paper's net total at most 900,000,000,000. A longer number is a Thai 400 (never a 500), and 0.004 is refused rather than stored as 0.00. The form and the mock check the same.
- **History** (type=GI) is paged like the desk (50 a page, true total, no silent cut), the date range cuts on the issue date, the view chips, count cards, sort and Excel export are hidden there, and `%`, `_`, `\` in the search mean themselves.
- **First number.** The month's counter starts at 0, so the first paper is `GI-YYMM-0001`. The manager can set the next number upward once (ตั้งเลขถัดไป, `PUT /api/goods-issues/next-number`), so papers already numbered by hand this month are not repeated; no code change is needed.
