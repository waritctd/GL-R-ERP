# 0026. ส่งของออก as the delivery desk, and the warehouse manager's own statuses

**Date**: 2026-12-16
**Status**: In Progress

## Summary

Problem request #141. The warehouse (delivery) manager found that jobs reach ส่งแล้ว without her touching them, that requests set to ตามรอบรถ with no round are not in her queue, and that she needs statuses of her own. She wants the list laid out as in #140. The owner approved an interactive prototype on 2026-12-16 and asked for these behaviours to be fixed too.

This spec replaces three rulings of spec 0023 (marked there): the default view ต้องทำ, "Excel export parked", and who may record a delivery.

## Owner rulings (2026-12-16)

1. Sales must not record deliveries. Only the warehouse manager does (`WarehouseStaff.isPlanner`, never a fixed employee). She sees which orders need delivery and opens the rounds herself.
2. She may add her own delivery statuses. Each counts as either the queue or delivered.
3. Cards, chips and columns use her wording. The look stays the portal's own.
4. A tax invoice may be issued by the people who hold the existing `ISSUE_TAX_INVOICE` grant and by the warehouse manager. Import never.
5. ใบจ่ายสินค้า, ใบยืมสินค้า and ใบคืนสินค้า come later. Not built here.

## Who may act (the backend decides)

- **Record a delivery** (`POST /api/delivery-requests/{rid}/deliveries`, the legacy `/api/tickets/{id}/deliveries*`, the pickup handover, the `RECORD_PARTIAL_DELIVERY` and `COMPLETE_DELIVERY` actions, the viewer flag `canRecordDelivery`): the warehouse manager only. A rep, the CEO and other warehouse staff get 403. The legacy ticket routes refuse warehouse staff outright, because they answer with the whole priced deal; the manager records through the price-free round route.
- **Set a status** (`PATCH .../ship-status`): the manager only. Sales reads the status.
- **Sales still creates, edits and sends a request** and sets the customer code (`canWriteDeliveryRounds` is unchanged). A job with goods ready and no request points the rep to sending the request to the warehouse.
- **Issue a tax invoice**: one rule, `auth/TaxInvoiceIssuer` (grant holders or the manager, never import), used wherever the grant means "who may issue". Money views stay grant only (`holdsGrant`), so the manager still sees no prices and no expected amount. For a SENT request she can check and issue in one step; returning it to sales with a reason stays. No grant is written to any data.
- A hand-set job stage (such as DELIVERED) or an automatic stage change never delivers a request. Classification reads only delivery records and quantities.

## Queue and delivered

- **Queue** (รอออกใบกำกับภาษี / อยู่ในคิวรอส่ง): every sent request not yet delivered: waiting for its invoice, ตามรอบรถ with no round (shown as ยังไม่ได้จัดรอบรถ), on an open round (date and slot), pickups not collected, partly delivered, postponed.
- **Delivered** (ส่งสินค้าแล้ว): what the manager recorded, what already counted as delivered before (old records, imported rows marked ส่งมอบสินค้าเรียบร้อย), or a status on the delivered side.
- **Ruling 6 (2026-12-16): cancelled requests leave the queue.** ship_status CANCELLED is neither queue nor delivered. It shows only under ทั้งหมด with the status ยกเลิก, and counts in all only (all can be more than queue + delivered), even if some goods were delivered before the cancel. Home, the tab badge, the เอกสารขาย shortcut and the record picker share one rule (`UNPLANNED_WHERE`), so the badge equals the queue count. She can still change a cancelled request to another status, which puts it back in the queue.
- Choosing a delivered-side status opens the record dialog and saves both together. A partial quantity keeps the job in the queue. A request with no item lines is recorded as delivered in full after a confirmation.
- **Ruling 8 (2026-12-16): imported requests (INVOICED, no item lines).** No data is changed: ones already marked delivered stay in ส่งสินค้าแล้ว, and no migration or script touches their status; ones without a delivered status are in the queue through the goods-left rule alone. The warehouse manager changes the status of any such request herself, both ways and as often as needed (delivered to any queue status or ยังไม่ระบุสถานะ, and back to delivered, her own statuses included). This is only a status change: the undo refusals of ruling 7 (commission, close confirmed, paid) apply only to undoing a recorded delivery of a request with item lines and never block it, because some imported requests already sit at CLOSED_PAID or have a commission. The deal's stage, fulfilment, commission and invoice stay as they are; a delivered trip stop is cleared so the request does not stay finished through it; both histories get the event. Once moved back it is in the queue, home, the badge and plannable on a trip whatever the deal's stage, while the deal is ACTIVE (nothing on the queue, trip or record path reads the sales stage).
- **Ruling 7 (2026-12-16): the manager can undo a recorded delivery** (V287). Row menu: ย้ายกลับไปคิวรอส่ง on a delivered row, ยกเลิกการบันทึกล่าสุด on a partly delivered queue row, each with a confirmation naming the date, pieces and who recorded it (`GET /delivery-requests/{id}/deliveries/latest`, `POST .../deliveries/undo`). One undo takes the newest record only; records made by sales before this change can be undone too. Only `canRecordGoods` (everyone else 403). One transaction, trip then deal: it puts back each line's `qty_delivered`, the deal's fulfilment status, the sales stage if that recording advanced it, marks the trip stop no longer delivered (a finished trip is not reopened; the request is back in the queue, not scheduled), and clears the request's delivered-side status. New records store the previous fulfilment and stage; older ones derive them from what remains. The undone record moves to `sales.delivery_record_undone` (+ who and when) so no reader counts it; both histories get a new event. Refused with 409 and who to contact when the deal is not ACTIVE, account confirmed it ready to close, or an active commission exists. The tax invoice is never touched. Sales owner is told; account too when the undone record had completed the delivery. No stock is moved at record time, so none is moved back.

## Her own statuses (V286)

Table `sales.delivery_ship_status` (code, label, group QUEUE or DELIVERED, system, active, sort, created by and at). The built-in eight are seeded locked (DELIVERED is the only delivered-side one). The two CHECK constraints on `ship_status` are replaced by foreign keys, so old rows stay valid. A used status is stopped (เลิกใช้), never deleted; its group cannot change once used; duplicate or empty labels are refused. "จัดการสถานะ" is the last item of the status menu. Every screen, the report, the exports, notifications and the history print the label from the catalog.

## The desk

Cards: งานทั้งหมดที่ฝ่ายขายร้องขอ, รอออกใบกำกับภาษี / อยู่ในคิวรอส่ง, ส่งสินค้าแล้ว. Chips: ทั้งหมด, รอออกใบกำกับภาษี / อยู่ในคิวรอส่ง N, ส่งสินค้าแล้ว N. Opens on ทั้งหมด, newest day first. Columns, the first four sortable: วันที่ส่งสินค้า, ชื่อลูกค้าที่ออกใบกำกับภาษี, เลขที่ใบกำกับ / เอกสารอื่นๆ, สถานะของงาน (the menu is in the row), หมายเหตุ, การทำงานต่อ. A row with no invoice is tinted and reads "รอออกเอกสาร - ใบกำกับภาษี", with ออกเอกสาร for those who may issue. A delivered row says how and by whom it was recorded, or that it was imported. Search, a วันที่ส่ง range, Excel export of the filtered rows, and บันทึกการส่งสินค้า for the manager. The รอบการจัดส่ง tab's button reads "เปิดรอบรถ". No document type filter. On a phone (390 px) each row is a card, controls are 44 px.

## API

- `GET /api/delivery-trips/outbound?view=ALL|QUEUE|DELIVERED&q=&from=&to=&sort=date|customer|doc|status&dir=&page=&size=` → `{ today, counts: { all, queue, delivered }, page, size, total, items }`. Paged on the server (size 50, at most 100); counts cover the whole filtered set. Same access as `home` (import refused).
- `GET /api/delivery-trips/outbound/export` (same filters, xlsx, 5,000 rows at most).
- `GET|POST /api/delivery-requests/ship-statuses`, `PATCH /api/delivery-requests/ship-statuses/{code}` (writes: the manager).
- `POST .../deliveries` takes an optional `shipStatus`.

## Tests

`DeliveryDeskIntegrationTest` (who may record, sales still sends, the manager issues and import does not, ตามรอบรถ without a round stays queued, a hand-set stage does not deliver, her status in each group, old rows after the migration), the revised outbound test, and the frontend desk and catalog tests.

## Alerts for the warehouse manager (owner, 2026-12-16)

Every new job in her queue alerts the warehouse manager (`WarehouseStaff.managerRecipientIds`) by bell and by mail, at two moments. No daily summary and no scheduled job; the job's stage does not change at either.

- **Sales sends the request** (`DELIVERY_REQUEST_SENT`): bell title งานใหม่ในคิวรอส่ง · รอตรวจเอกสาร; mail subject the same followed by the request (job code and round); lead ฝ่ายขายส่งคำขอส่งของใหม่ งานเข้าคิวรอส่งแล้ว; next step ตรวจเอกสาร แล้วออกใบกำกับภาษี หรือส่งต่อให้ Sales Support. The configured document-check cc stays on this mail. A request sent again after it was returned alerts again; her own undo or status change does not.
- **Tax invoice issued** (`TAX_INVOICE_CONFIRMED`): bell title and subject ส่งของได้ · รอจัดรอบรถ, the subject followed by the IV number; lead ออกใบกำกับภาษี <IV> แล้ว ส่งของได้; next step จัดรอบรถ. For a customer pickup (รับเองที่โกดัง / ที่โชว์รูม) the title is ส่งของได้ · รอลูกค้ามารับ and there is no next-step line. No cc.
- **Both mails**: เรียน ผู้จัดการฝ่ายคลัง, then ลูกค้า, งาน, วันที่ต้องการ (Buddhist era), the place or the pickup way, ผู้ติดต่อ, ฝ่ายขาย, the item lines (left out when there are none), สิ่งที่ต้องทำต่อ and the portal button. No prices. Sent after the commit; a mail failure never rolls the action back.
- **Always**: she is alerted when she sent or issued it herself (the actor exclusion is lifted for the manager only). She gets one bell and one mail per event: the general invoiced message is not also sent to her. Everyone else's recipients, wording, links and exclusions are unchanged.
- **Link**: for her, the ส่งของออก list filtered to the job (`/fulfilment?leg=out&q=…`; the row still leads on to the ticket where documents are checked). Others keep `/tickets/{id}?tab=ship`.
- Code: `NotificationRepository#notifyWarehouseAlert`, `SalesNotificationMailer#emailWarehouseAlert`, `DeliveryRequestService#alertBody`. The mock mirrors titles and links.

## ลบรายการ: removing a wrongly imported request (owner, 2026-12-16)

The warehouse manager can delete an imported request from the desk. Built in V289.

- **Who**: only the warehouse manager (`WarehouseStaff.isPlanner`, via `TicketService#canRecordGoods`). Every other role gets 403, and the row never carries the item for anyone else (`removable` is false for them).
- **What**: only an import: sent to the warehouse (SENT, FORWARDED or INVOICED, never a sales draft), no `delivery_request_line`, no `delivery_record`, no stop on any trip (planned, delayed or delivered; a removed stop does not count), and no receipt linked, so money is never hidden from accounting (`DeliveryRequestRepository.REMOVABLE`, one SQL expression shared by the desk flag and the service check). Anything else gets 409 with a Thai message that points to ยกเลิก. A request sales sent with items is only ever cancelled.
- **How**: soft delete. `sales.delivery_request` gets `removed_at`, `removed_by`, `removed_reason` (all set together, reason 5 to 1000 characters). A `REQUEST_REMOVED` row goes into `delivery_request_event` (kind added to its check), so the history keeps who, when and why. Nothing is erased. `POST /api/delivery-requests/{rid}/remove` with `{ reason }`, under the ticket lock like the undo.
- **Gone from**: the desk (ทั้งหมด, รอส่ง, ส่งแล้ว), its counts, the Excel export, the trip candidates and the manager's waiting list (all through `DESK` and `ITEM_FROM`), the job page's delivery list, the delivery report, the awaiting-invoice and issued lists, the invoiced total and invoice-number holder, the sales documents list, the ใบจ่าย job picker and its job lookup, the job path, the deal party round summary, the credit note invoice lookups, and the customer-code suggestions. Kept on purpose: `nextRoundNo` (a removed round keeps its number, so numbers never collide).
- **UI**: ลบรายการ in the row's ⋯ menu (danger tone) on rows that qualify. A confirm sheet names the customer and invoice number, takes the required reason, and says it can not be undone from the screen. Afterwards the notice reads ลบรายการแล้ว.
- **Not offered yet**: ใบยืมสินค้า, ใบคืนสินค้า, ใบรับคืน.

## Left out

- Undoing more than the newest record in one step (done one at a time).
- ใบจ่ายสินค้า, ใบยืมสินค้า, ใบคืนสินค้า (ruling 5).
