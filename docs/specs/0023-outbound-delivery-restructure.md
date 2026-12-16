# 0023. ส่งของออก, รอบการจัดส่ง and รายงานขนส่ง for the delivery team

**Date**: 2026-12-14
**Status**: In Progress

## Summary

Problem request #127. The delivery (warehouse) team sent a 12-page PDF to restructure การขนส่ง › ส่งของออก, รอบรถ and รายงานขนส่ง. In short:

- ส่งของออก becomes one full-width list. Its ⋯ menu is the delivery status picker. ตามรอบรถ opens a delivery form, which files the request on a trip.
- The trips move to their own tab, รอบการจัดส่ง.
- Notifications go to the sales owner and the driver, inside the portal.
- Trip changes go into the history.
- A wrong proof of delivery can be replaced or removed.
- The report gains a document-number sort and an Excel export.

## Owner rulings (2026-12-14)

- Notifications go through the portal, not Google Calendar. Sales owners get the bell and its mail; the matched employee driver gets the bell and its mail too (owner, 2026-12-14: first the bell only, then mail added).
- The driver is either Sales Support or an outsourced driver. The portal notifies an employee driver. It never errors on an outsourced one.

## Who is who

- **Warehouse manager (planner)**: `WarehouseStaff.isPlanner`. An active warehouse person whose position starts with "ผู้จัดการ". If nobody holds that title, every warehouse person counts. The frontend flag is `canPlanDeliveries`.
- **Warehouse staff**: `WarehouseStaff.is` (role `warehouse`). On the frontend this is `isWarehouseStaff`.
- **Sales owner**: the job's `created_by`, plus its keyer and the request's requester. These are the people `DeliveryTripService#tellTogether` already notified.
- **Sales Support**: holds the `MANAGE_ALL_SALES_DOCUMENTS` grant. When matching a driver, a person whose position name contains "support" also counts.

## Requirements by PDF page, and what was built

| Page | Requirement | Built |
|---|---|---|
| p1 | Remove the ลูกค้ามารับเอง panel. Pickups stay in the one list, told apart by status. | The panel is gone. Pickup rows carry their status chip, or "ลูกค้ามารับเอง" when no pickup status is set. |
| p2 | Remove the รอบรถสัปดาห์นี้ panel, so the list is full width. The name opens the คำขอส่งของ page, with a way back. | The list is full width. The name links to `/shipping/rounds/:rid`, with router state `{ back: '/fulfilment?leg=out' }`. The round page's back link and crumb return to ส่งของออก. |
| p3 | ⋯ offers the nine statuses. The chosen status shows on the row. Remove จัดรอบรถ. | ⋯ is "เปลี่ยนสถานะ", with ยังไม่ระบุสถานะ plus the eight `ship_status` values. The row shows the chip. จัดรอบรถ is gone. |
| p4–5 | ตามรอบรถ opens a delivery form. It is prefilled with the contact, phone, place with a map link, and the sales note. The warehouse picks the date, เช้า/บ่าย, one of seven vehicle types, and an optional driver. No สายส่ง. The button reads บันทึกข้อมูลการจัดส่ง. | Built as `DeliveryFormSheet` and `POST /api/delivery-trips/schedule`. The request joins the open trip with the same date, slot and vehicle type, or a new trip is opened. |
| p6 | No Google Calendar. Notify the sales owner and the driver. The driver rule is below. Add a new tab, รอบการจัดส่ง, with its columns and a เปิดดู button. | Sales gets the bell and mail, the matched employee driver the same. The tab is `TripsSchedule`: one row per job on a trip. |
| p7 | เลื่อนส่ง, แก้ไขรอบรถ and ยกเลิกรอบรถนี้ notify the sales owner. | Done in `DeliveryTripService` delay, update and cancel. |
| p8 | Fix "คัดลอกทุกจุดส่งไปส่ง LINE คนขับ" and give feedback after copying. แก้ไขรอบรถ is for the manager only; other staff get เลื่อนส่ง and a 403. | `copyText` falls back to a textarea and `execCommand`. A visible line says it was copied, and a failure shows the text to copy by hand. Edit, cancel, deliver and schedule check the planner. Read, delay and other docs accept any warehouse person. |
| p9 | Every เลื่อนส่ง, edit and cancel goes into the request's history and the job's history. | Request events are `TRIP_PLANNED`, `TRIP_DELAYED`, `TRIP_EDITED` and `TRIP_CANCELLED`. Job events are `DELIVERY_TRIP_CHANGED`. |
| p10 | A wrong proof of delivery can be replaced or removed softly, and the old file stays reachable. | `POST …/proof/{attachmentId}/replace` and `…/remove`. The old file becomes `DELIVERY_PROOF_REMOVED`. Request events are `PROOF_REPLACED` and `PROOF_REMOVED`. The job event is `DELIVERY_PROOF_CHANGED`. |
| p11 | The status set with เปลี่ยนสถานะ shows on every page that shows delivery status. | `RoundItem` carries `shipStatus` and `shipRemark`. Every status or trip write refreshes the warehouse lists, the round page, the report and the job's delivery tab. |
| p12 | Sort รายงานขนส่ง by document number, and export the filtered rows to Excel in 12 set columns. | The report orders by `invoice_number NULLS LAST`. `GET /api/delivery-requests/report/export` returns xlsx from `ShippingReportExporter`. |

## Data (V282)

- `sales.delivery_trip`:
  - `route` drops NOT NULL.
  - New `vehicle_type` VARCHAR(40), with CHECK `chk_delivery_trip_vehicle_type`. The seven types are: รถมอไซค์, รถกระบะ (บริษัท), รถกระบะ (รถจ้าง), รถ 6 ล้อ (ธรรมดา), รถ 6 ล้อเฮี๊ยบ, รถ 10 ล้อ (ธรรมดา), รถ 10 ล้อเฮี๊ยบ.
  - New `driver` VARCHAR(120), free text.
- `sales.delivery_trip_round.other_docs` VARCHAR(500): เอกสารอื่น ๆ, stored on every row of one job on one trip.
- `chk_delivery_request_event_kind` gains the six kinds `TRIP_*` and `PROOF_*`.
- `chk_event_kind` is redeclared in full with `DELIVERY_TRIP_CHANGED` and `DELIVERY_PROOF_CHANGED`.
- The rollback steps are in the migration's header.

## API

New endpoints:

| Endpoint | Who | Returns |
|---|---|---|
| `POST /api/delivery-trips/schedule` `{ roundId, deliveryDate, timeSlot, vehicleType, driver?, contactName?, contactPhone?, deliveryAddress?, deliveryMapUrl? }` | Planner | Trip |
| `GET /api/delivery-trips/list?range=THIS_WEEK\|NEXT_WEEK\|ALL&q=` | Readers of `home` | `{ today, trips, truncated }`, at most 300 trips |
| `GET /api/delivery-trips/outbound?view=TODO\|ON_TRIP\|DELIVERED\|ALL&q=&from=&to=` | Readers of `home` | `{ today, counts, from, to, items, truncated }`, see "ส่งของออก views" |
| `GET /api/delivery-trips/driver-match?name=` | Planner | `{ name }`: whom the typed driver would notify, null when outsourced |
| `PATCH /api/delivery-trips/{id}/tickets/{ticketId}/other-docs` `{ otherDocs }` | Any warehouse person | Trip |
| `GET /api/delivery-requests/report/export?from&to&status&q` | The report's readers | xlsx |
| `POST /api/delivery-requests/{rid}/proof/{attachmentId}/replace` (multipart `file`) | Whoever may attach a proof | `{ round }` |
| `POST /api/delivery-requests/{rid}/proof/{attachmentId}/remove` | Whoever may attach a proof | `{ round }` |

Changed:

- `PUT /api/delivery-requests/{rid}/ship-status` accepts `UNSET`, which clears the status.
- `GET /api/delivery-trips/home` is open to every warehouse person.
- `POST /api/delivery-trips/{id}/rounds/{rid}/delay` is open to every warehouse person.
- `Trip` gains `vehicleType` and `driver`.
- `RoundItem` gains `shipStatus`, `shipRemark`, `otherDocs` and `canOpen` (whether `detail()` would open for the viewer, so a list shows a plain name instead of a link that ends in 403).
- `TripPlanDto` (the sales "จะส่งถึงลูกค้า" card) gains `vehicleType` and `driver`.
- `GET /api/delivery-requests/report/export` answers with `X-Export-Rows` and `X-Export-Truncated` headers; the report screen says when the file was cut at 5,000 rows.
- `DetailResponse` gains `canChangeProof`.
- `TripRequest` gains `vehicleType` and `driver`, and its `route` is optional.

`PATCH /api/delivery-requests/{rid}/pickup` stays, but no screen calls it any more. It is listed in `UNREACHABLE_FROM_UI`.

## Decisions taken where the PDF was silent

1. **Name link.** The name goes to the request's own page (`/shipping/rounds/:rid`), not the job page. The back link returns to ส่งของออก when opened from there, and to the report otherwise.
2. **Status menu.**
   - ตามรอบรถ on an INVOICED request opens the delivery form, for the planner, from ส่งของออก, the round page and the job's ส่งของ tab alike (all three go through `ShipStatusSheet` / `ScheduleDeliverySheet`). On any other request it only sets the status, since no trip can be made before the invoice.
   - สินค้าชำรุด, แก้ไขเอกสาร, ยกเลิก and อื่น ๆ open the existing status sheet with the status preselected, because these take a reason or a remark.
   - ยังไม่ระบุสถานะ, ตามรอบรถ (not invoiced), the two pickups and ส่งมอบสินค้าเรียบร้อย are set directly. A damage remark or an อื่น ๆ remark does not carry over to another status, on the direct path or through `markByRound`.
   - ยังไม่ระบุสถานะ (`UNSET`) clears the status and leaves the pickup flag and any trip untouched.
3. **Who sets a status from ส่งของออก.** The planner only, as before (`setShipStatus`). Other warehouse staff read the list, with a note that points them to เลื่อนส่ง on รอบการจัดส่ง.
4. **Trip grouping.**
   - A request joins an OPEN trip with the same date, slot and vehicle type, whose driver is empty or equal (case ignored). A trip already carrying the typed driver is preferred over an unassigned one. Two different named drivers make two trips. A typed driver fills an empty one, also when the request is already on that trip.
   - `schedule()` locks the trips it may touch (the current one, the target, the request's delayed ones) lowest id first, before the deal (the order `deliver` uses), then looks again and retries up to three times if the picture moved (409 after that).
   - Rescheduling moves the request off its current open trip. A trip left with no PLANNED stop is closed (`settleTrip`): DONE when something was delivered on it, else CANCELLED, and it stays OPEN only while a delayed stop waits on it. A delayed row of the same request on an older trip is retired and its เอกสารอื่น ๆ carried to the new row.
   - An edit may not empty a trip (400 pointing to ยกเลิกรอบรถนี้). A stop that leaves for a pickup or a cancel (`setShipStatus`) leaves its trips through the same settle rule.
   - Recording a delivery that completes the request on the job page marks its row DELIVERED on the open trip and finishes the trip when nothing is left. The trips tab and the trip dialog show the delivery status of each row.
   - ส่งของแล้ว in the trip dialog does the same for each stop it delivers, and also sets the request's `ship_status` to DELIVERED (ส่งมอบสินค้าเรียบร้อย) with the normal STATUS_SET history event by the actor, in that stop's own transaction, when nothing is left to deliver. Only from ตามรอบรถ or no status: damaged, document corrected, other, cancelled and an existing DELIVERED stay, and the remark is kept. No second notice goes to sales. The job page's บันทึกการส่งสินค้า is unchanged.
5. **Driver notification.**
   - The typed name is normalised: spaces collapsed, case ignored, and a leading "คุณ" dropped.
   - A full name (Thai or English) matches any active employee when exactly one has it (among namesakes, the one Sales Support person). A nickname or first name matches only an active Sales Support employee, and only when exactly one does. Anything else is nobody: the driver is treated as outsourced and nothing fails.
   - The delivery form shows under the driver field who will be notified, or that the driver counts as outsourced (`driver-match`).
   - The actor is never notified. One notice per action: a trip edit tells the driver once (added, removed and changed together); a replaced driver is told the trip is no longer theirs; a delay, a cancel, a pickup or cancel of a stop and an undo of a delay tell the driver too. Sales notices leave the driver out, so a driver who owns the job hears once.
   - The notice carries date, slot, vehicle, place and contact in its text. Its link opens the trips tab where the driver may read it (`/fulfilment?leg=trips&trip=ID` for the warehouse, `/my-orders?leg=trips&trip=ID` for sales); a driver in any other role gets the text and no link. A cancelled trip is no longer listed, so those notices link to the tab without `trip=`.
6. **Notice wording.**
   - Scheduling says "กำหนดวันส่งสินค้าแล้ว", with the date, slot, vehicle type, driver, place and contact.
   - An edit notifies on any field change and lists before and after.
   - A cancel says "ยกเลิกรอบรถ".
   - A delay says "เลื่อนส่งสินค้า".
7. **History text.** Trip and proof events store their human text in `delivery_request_event.reason`, which is 5–1000 characters. The round page shows it as the detail line, without the "เหตุผล:" prefix.
8. **Proof of delivery.**
   - Who may replace or remove a proof follows the attach rule: warehouse on a non-draft request, or the request's writers. The request must be INVOICED.
   - No reason is asked and no notification is sent.
   - Removed proofs do not count towards the 10-file limit and stay downloadable, struck through on the round page.
   - The same ⋯ menu (`ProofChange.jsx`) is on the job's ส่งของ tab, for whoever may attach a proof there; a change refreshes the round page, the job's request list and its file list.
9. **Export.**
   - The amount (`invoice_total`, the one stored value, never copied) is filled for every reader, the warehouse too, and so is the report's column. It is blank when the round has none (not invoiced, voided, or imported without one), never 0.
   - The report screen shows the same twelve columns, in this order and with these header texts, from the same query (`ReportItem.sheet` is the export's row), then สถานะ with its remark and corrections. Desktop is a table that scrolls sideways inside its own container; phone width stacks each row as a card of label and value pairs. Dates in Buddhist era, the amount right-aligned at 2 dp, "—" when absent.
   - At most 5,000 rows. The server says when the filter matched more (`X-Export-Truncated`) and the report screen shows it.
   - ใบจอง is the job's code. ผู้ขาย is the job owner's name. วดป.ส่ง is the trip date (the planned stop's, else the delivered one's), else the planned ship date.
   - The name, tax id and branch come from the invoice customer.
   - Dates are written as Buddhist-era text (d/m/yyyy). The amount is a number at 2 dp, HALF_UP.
10. **Report sort.** By invoice number, then the job's display code, request number and id. There is no header toggle.
11. **รอบการจัดส่ง tab.**
    - It is built from `GET /delivery-trips/list`: สัปดาห์นี้ (every open trip and this week's finished ones), สัปดาห์หน้า and ทั้งหมด (newest first), with a search over invoice number, customer, project, job code, เอกสารอื่น ๆ and driver. At most 300 trips; the screen says when it was cut. A link to a trip outside the range widens it to ทั้งหมด. Each row is one job on one trip, and one job's invoice numbers are joined.
    - Any warehouse person edits เอกสารอื่น ๆ while the trip is open. Sales and the CEO read only.
    - The new-trip button moved here from ส่งของออก. The manual trip form keeps สายส่ง, now optional, and gains เช้า/บ่าย, vehicle type and driver.
12. **Copy text.** The text holds the date, slot, vehicle type, driver, route and vehicle, then only the stops still on the trip. A delayed stop is left out.
13. **Access.**
    - Every warehouse person now lands on การขนส่ง and passes the self-service lock for `/fulfilment`, `/shipping/rounds/*` and `/warehouse`. Before, only the planner did.
    - A warehouse person who is not the manager gets no นำของเข้า tab, because the server lets only the planner read it.
14. **ส่งของออก after scheduling.** A request on an open trip leaves the to-do list (ต้องทำ), as before, and shows under อยู่ในรอบรถ in the same list (see "ส่งของออก views"). A delayed one comes back to the to-do list.

## ส่งของออก views (request #140, 2026-12-15)

> **Replaced by [spec 0026](0026-delivery-desk.md) (request #141, 2026-12-16):** the default view is now ทั้งหมด (not ต้องทำ); the four views become ทั้งหมด, รอออกใบกำกับภาษี / อยู่ในคิวรอส่ง and ส่งสินค้าแล้ว; the list is paged and sortable; the Excel export is built; and only the warehouse manager records deliveries or sets statuses. The text below is kept as history.

ส่งของออก is one list of every delivery request, in four views picked by three count cards (ต้องทำ, อยู่ในรอบรถ, ส่งแล้ว) or by chips (those three and ทั้งหมด). The default is ต้องทำ, the to-do list above.

- **Groups, none overlapping**, over the requests of live deals. ต้องทำ is exactly what `home` lists as toCheck, toInvoice, waiting and pickups (one shared SQL predicate). อยู่ในรอบรถ is an invoiced request with goods left that is PLANNED on a trip. ส่งแล้ว is an invoiced request with nothing left; it also counts when its deal is COMPLETED, since delivering a request does not end the deal's ACTIVE life, only the CEO's close does.
- **Day filter** วันที่ส่ง (ตั้งแต่ / ถึง) filters ส่งแล้ว only, on each row's day: the last delivery's Bangkok day (else the delivered stop's trip date (never later than today, for a trip delivered ahead of its day), else the planned ship date, else the invoice date, so an imported request with no other date is still found). ต้องทำ and อยู่ในรอบรถ never depend on dates, so their rows and counts ignore it and the inputs show only in ส่งแล้ว and ทั้งหมด. With no dates, ส่งแล้ว shows only the last 30 days and the screen says so (ทั้งหมด: ส่งแล้วแสดง 30 วันล่าสุด); choosing dates reaches further back.
- **Search** matches the buyer and customer name, invoice number, job code, project name and the request's note, in every group. Counts on the chips and cards follow the search, and the dates for ส่งแล้ว, whatever view is shown. With no search typed, ต้องทำ always equals the tab badge.
- **Rows** keep their style. อยู่ในรอบรถ rows show the trip's date, slot and vehicle type and a ดูรอบรถ button (the trips tab with that trip open); ส่งแล้ว rows show ส่งเมื่อ; in ทั้งหมด each row carries its group. The status menu stays the planner's on every row.
- **API**: `GET /api/delivery-trips/outbound?view=&q=&from=&to=`, same access as `home`, no money, at most 300 rows (`truncated`). The view, search and dates live in the address (`?view= ?q= ?from= ?to=`).
- **Requests with no item lines (request #141).** Requests imported from the tax invoice register are INVOICED but have no rows in `delivery_request_line`, so there is no quantity to count. One rule, shared by the SQL (`DeliveryTripRepository.WORK_LEFT`) and the service (`DeliveryRequestService#workLeft`): an invoiced request with lines has work left while goods remain; one with no lines has work left until its `ship_status` is on the delivered side of the status catalog (DELIVERED or one of her own delivered-side statuses, spec 0026) or a stop of it on a trip is DELIVERED. Work left and on no open trip is ต้องทำ (in `home` too, by `customer_pickup`); work left and PLANNED on a trip is อยู่ในรอบรถ; no work left is ส่งแล้ว. For these requests the planner can file them on a trip (`POST /api/delivery-trips/schedule`), set a pickup status, cancel, or set ส่งมอบสินค้าเรียบร้อย, and ส่งของแล้ว on the trip finishes the stop and sets DELIVERED without recording quantities. ลูกค้ารับของแล้ว (`recordDelivery` with `complete`) also works: it sets DELIVERED and finishes the stop on an open trip, with no delivery record. The job's own stage does not move, since no delivery quantity is recorded. Requests with lines behave as before.
- **Parked** (the Excel export of the list is built since spec 0026): a filter by document type (ใบกำกับ, ใบส่งของ and so on). Not built or shown.

## Gaps

- The delivery form edits the request's first contact, its place and its map link on the request itself (source TYPED), with a history line (`TRIP_EDITED`); further contacts stay as sales entered them. หมายเหตุจากฝ่ายขาย stays read only.
- A driver who is neither warehouse nor sales (for example account) gets the notice text with no link.
- The warehouse sees the invoice total (จำนวนเงินรวม vat) and nothing else of money (owner ruling 2026-12-14, as in its own register sheet): in the Excel export, in a column of รายงานขนส่ง, and as `invoice.total` on the request page. `recordedAmount`, `receiptId`, `paymentState`, unit prices, quotation values and line amounts stay hidden from it. The value is `sales.delivery_request.invoice_total`, read as it is (no migration, never copied); it is blank when the round has none. The PDF's column is filled only for readers who may see money.
> Reversed in part by spec 0027 (2026-12-16): the warehouse sees **selling prices** on the ใบจ่ายสินค้า endpoints only. Never cost, margin or commission; no other delivery screen gains prices.
- Sales notices use the existing bell plus mail channel; the matched employee driver's is the bell plus mail too (`notifyEmployeeAtLinkTitled`), with its title as the message's first line because the notifications page shows the message alone (the mail repeats it as its subject). An outsourced driver, and the actor, get nothing. There is no LINE push.
- The mock API's export is a tab-separated text stand-in, downloaded as .txt. The real API returns xlsx.

## Tests

- `DeliveryRequestIntegrationTest`:
  - Trips: a non-manager is refused edit and cancel (403) but reads and delays. Edit, delay and cancel notify the owner and write both histories.
  - Delivery form: grouping by slot and vehicle; a matched driver is notified with a link they can open; a duplicated name notifies nobody; a non-manager gets 403 and a bad vehicle 400; เอกสารอื่น ๆ.
  - A trip closes when its last stop is delivered on the job page; a delayed stop rescheduled leaves no open trip; an edit cannot empty a trip.
  - A nickname outside Sales Support notifies nobody; the sales card carries vehicle type and driver.
  - ส่งของออก views: one request moves TODO, ON_TRIP, DELIVERED with the counts, the 30 day default and search following; sales reads, import gets 403. Requests with no item lines (#141): BY_ROUND is ต้องทำ, scheduled is อยู่ในรอบรถ, ส่งของแล้ว on the trip and ลูกค้ารับของแล้ว give ส่งแล้ว, an imported DELIVERED stays ส่งแล้ว.
  - Report: proof replace and remove, and the export's cells per reader.
- `ShippingReportExporterTest`: header order, Buddhist-era dates, HALF_UP amount, blank cells.
- Frontend:
  - `ShippingPage.test.jsx`: the planner gets the menu and the link but no จัดรอบรถ. Staff get read-only and no นำของเข้า.
  - `tripText.test.jsx`: the copy text.
  - Permission and nav tests updated for the warehouse role.
