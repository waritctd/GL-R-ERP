# 0021. การขนส่ง tidy up: one switch, clear round names, lighter deal tab

**Date**: 2026-12-12
**Status**: In Progress

## Summary

The transport screens say the same thing in three places, and the word "รอบ" means three different things. This spec keeps three tabs but renames two of them (ขาเข้า becomes นำของเข้า, ขาออก becomes ส่งของออก, รายงานขนส่ง stays), moves the extra switch inside นำของเข้า, gives each kind of round its own name, and makes the deal's ส่งของ tab open with the IR block instead of hiding it in a fold. No table, endpoint or access rule changes. Screen text, backend messages, notifications and staff mails change together in one release.

## Context

Request #126 showed the cost of the repeats. A Sales Support user could not tell where an IR is created, or what ขาเข้า is for, because:

- People who may open both transport screens see a switch ("รอบขนส่ง / รายการของทีมขาย") stacked above the tabs (ขาเข้า, ขาออก, รายงานขนส่ง). Both sides of the switch show the same ขาออก queue. Since v2.46.0 all four Sales Support see this.
- "รอบ" names an import shipment round ("รอบขนส่ง"), a delivery request on the deal ("รอบ", "รอบที่ 1", "รอบส่งของ") and a warehouse truck trip ("รอบส่ง"). The same person meets all three in one day.
- The deal's ส่งของ tab keeps create IR, the IR cards per factory, the import steps and a delivery table inside one fold ("การนำเข้าและการส่งมอบ (รายละเอียด)"). The steps repeat ขาเข้า, the table repeats the delivery requests above it, and the one button a rep needs is hidden.

Forces: reps work on a phone in a hurry, so few taps and never stuck. The backend decides permissions, so nothing here may move an access rule. Old links in mails, notifications and bookmarks must keep working.

## Requirements

**User stories**:
- As a Sales Support user, I want one row of tabs on การขนส่ง so that I am not choosing between two switches.
- As anyone reading a screen, a notification or a mail, I want each kind of round to have one name so that I know which one is meant.
- As a rep on a deal, I want the IR button to be the first thing in the ส่งของ tab so that I can create an IR without hunting for it.

**Acceptance criteria**:
- **AC-1**: การขนส่ง shows one row of tabs. The `shipping-switch` nav above the tabs no longer exists for any role.
- **AC-2**: A person who may open both `/fulfilment` and `/my-orders` sees a two way control inside นำของเข้า, "ตามรอบนำเข้า" and "ตามงานขาย". A person who may open only one sees no control and the same list as today.
- **AC-3**: `/fulfilment` opens ตามรอบนำเข้า and `/my-orders` opens ตามงานขาย. Using the control moves between the two addresses. Changing tab or view keeps every other part of the address (`?leg=`, `?deal=`), so old links such as `/fulfilment?leg=out` and `/my-orders?leg=report` still open the same tab.
- **AC-4**: The first time, the menu entry and the phone tab open ตามงานขาย for Sales Support (the all sales documents grant) and ตามรอบนำเข้า for everyone else who has the control. After a person uses the control, or arrives on either address by a link, the menu entry and phone tab open that last view, per user, on that device.
- **AC-5**: The deal's ส่งของ tab opens with a block titled "ใบขอซื้อ (IR)" that is not inside a fold. It holds, with the same conditions and test ids as today: จัดซื้อสินค้า, ออกใบขอซื้อ (IR), the three grey button hints, the factory picker, the required by note, the IR cards per factory, and for legacy deals the three manual step buttons.
- **AC-6**: The numbered "นำเข้าสินค้า" step box, its pointer note and the "(รายละเอียด)" fold are gone. The at a glance strip (status, ถึงไทย X/N โรงงาน, ส่งมอบ N%) stays as the header line of the IR block.
- **AC-7**: Each IR card shows one import status line: the IR's own import step label, plus "ถึงแล้ว X / Y" when only part has arrived. No expected arrival date is shown. The line is a link to นำของเข้า, ตามงานขาย, filtered to this deal, only when the person may open `/my-orders` and their list holds at least one row for this deal. Otherwise it is plain text.
- **AC-8**: `/my-orders?deal=<deal id>` shows only that deal's rows, with a chip showing the deal code that clears the filter when removed. An id with no rows shows the empty state, not an error. The filter works the same for a person with one leg and no tabs.
- **AC-9**: The per item delivery table (สั่ง, ส่งแล้ว, เหลือ, ที่มา) is no longer on the tab. One line "ส่งแล้ว X / Y (N%)" stays under the delivery requests with a "ดูรายการ" control that opens the same table in a sheet. ตั้งน้ำหนักคอมมิชชั่นต่อรายการ moves to the IR block header under the exact condition the code uses today (`can.setItemWeight`), unchanged.
- **AC-10**: The three names are used everywhere staff read them (screens, backend error messages, notifications, staff mails, the mock API): import round = "รอบนำเข้า", delivery request on a deal = "คำขอส่งของ" (numbered "คำขอส่งของ ครั้งที่ N"), warehouse truck trip = "รอบรถ". Customer documents and stored data are not changed. Words next to a delivery request follow it: "รอบนี้" becomes "คำขอนี้", "รอบหลัง" and "รอบถัดไป" become "คำขอถัดไป", and a count "N รอบ" becomes "N คำขอ". On their own screens the other two read "รอบนำเข้านี้" and "รอบรถนี้". Time slots (รอบเช้า), payroll, commission and revision rounds are not touched.
- **AC-11**: The tabs are named นำของเข้า (was ขาเข้า), ส่งของออก (was ขาออก) and รายงานขนส่ง, on screens and in every message that names them (the read only notes, notifications, staff mails). The page name การขนส่ง, the `?leg=in|out|report` values and every button's action stay as they are. Nothing any role can do today is lost, and no role gains an action.
- **AC-12**: A source guard test fails when the exact phrases "รอบขนส่ง" or "รอบส่ง" appear in the transport code (`frontend/src/features/fulfilment`, `warehouse`, `myOrders`, `tickets/delivery`, `tickets/DealFulfilmentPanel.jsx`, and the backend packages `importrequest`, `deliverytrip`, `deliveryrequest`). Test files are skipped.

## Options considered

### Option 1: Fix in place
Keep the two addresses, the two list components and all endpoints. Move the switch into นำของเข้า, rename strings, and reorder the deal tab.

**Pros**:
- Access rules and deep links do not move, so the blast radius is text and layout.
- Ships as one small release.

**Cons**:
- Two addresses for one page stay, which is a little odd to maintain.

### Option 2: One new page at `/shipping`
Merge both lists under a new address and redirect the old two.

**Pros**:
- One address, one access rule.

**Cons**:
- Every menu entry, notification link, lock rule and access test moves. High risk for no gain the user sees.

### Option 3: Move IR creation into การขนส่ง
The deal tab becomes status only.

**Pros**:
- All transport work in one place.

**Cons**:
- A rep must leave the deal to create an IR. More taps, against the phone in a hurry rule.

## Decision

**Chosen option**: Option 1: Fix in place

Keep the addresses, components, endpoints and access rules, and change only the control placement, the wording and the deal tab layout.

Calls made in this spec (the owner chose the first eight on 2026-12-12):
- Names: รอบนำเข้า, คำขอส่งของ ครั้งที่ N, รอบรถ.
- Tab names: นำของเข้า and ส่งของออก (owner, 2026-12-12, after seeing the boards).
- นำของเข้า default: by role, then remembered.
- Rename reach: everything staff read, backend included.
- Deal tab: IR block on top, import status as one line.
- Status link: นำของเข้า filtered to the deal.
- Addresses: keep both, each opens its view.
- The remembered pick lives in `localStorage` per user, the same way the warehouse name mode does (`features/warehouse/tripText.jsx`). Runner up: a server side preference, rejected as a new table for one toggle.
- The per item table moves to a sheet instead of being deleted, because "เหลือ" and "ที่มา" per item are shown nowhere else. Runner up: delete it.
- Old notification rows keep their old wording. Runner up: a data fix on stored text, rejected because production data is read only.

## Rationale

The problem is placement and wording, not capability, so the cheapest safe fix is the right one. Option 2 would touch the lock rules and the access tests to remove something users never see. Option 3 breaks the few taps rule for the people who raised the request. Fixing in place also keeps every old link alive, which matters because notifications and mails already sent point at the two addresses.

## Feature design

**Data model sketch**: none. No migration.

**State transitions**: none.

**API surface**: no endpoint is added, removed or reshaped. Only Thai message strings in existing responses change.

**Screens**

| Screen | Change |
|---|---|
| `ShippingPage` (การขนส่ง) | Drop `ShippingSwitch` above the tabs. Inside นำของเข้า, render the view control when `canAccessPath('/fulfilment')` and `canAccessPath('/my-orders')` are both true. |
| `ImportFulfilmentPage`, `MyOrdersPage` when not embedded (one leg users) | Unchanged apart from wording. No control. |
| Menu entry and phone tab `shipping` | Path comes from the remembered pick, else the role default. |
| `MyOrdersPage` | New `deal` query filter and its chip. |
| Deal ส่งของ tab (`DealFulfilmentPanel`, `PhoneFold` use) | IR block first and unfolded, status line per IR card, delivery total line with the table in a sheet. |
| `ShipmentRoundPage`, `ShippingRoundPage`, `WarehouseHome`, trip sheets, `DeliveryRoundsPanel` and its sheets | Wording only. |

**Who sees what on การขนส่ง** (unchanged rules, listed so every role is designed and checked):

| Role | Tabs | นำของเข้า | ส่งของออก |
|---|---|---|---|
| Import | none (one leg) | รอบนำเข้า, can act | not shown |
| CEO | three | control, both views, can act on rounds | read only |
| Sales Support with role `sales` and the all sales documents grant (three people) | three | control, both views, can act on rounds | read only |
| Sales manager with the grant (the fourth Sales Support) | three | control, both views, can act on rounds | read only |
| Sales manager without the grant, and other oversight readers | three | control, both views, read only | read only |
| Sales rep | three | ตามงานขาย only | read only |
| Warehouse planner | three | รอบนำเข้า, stripped read only view | can act |
| Staff with the no project order or showroom grant | none (one leg) | ตามงานขาย only | not shown |
| Account | no การขนส่ง | not shown | not shown |

The control and every link are decided by `canAccessPath`, never by a role name, so the self service lock keeps deciding as it does today. "Can act on rounds" comes from `runsImportSteps`, not from being able to open the address.

**Value sourcing**:

| Action | Value produced / displayed | Source |
|---|---|---|
| Show the view control | whether to show it | `canAccessPath('/fulfilment', user) && canAccessPath('/my-orders', user)`, the rule `ShippingSwitch` uses today |
| Pick the active view | `rounds` or `sales` | the address: `/fulfilment` is `rounds`, `/my-orders` is `sales` |
| Menu and phone tab path | which address to open | one shared helper `shippingHomePath(user)` used by `AppShell.jsx` and `phoneTabs.js`: `localStorage` key `glr.shipping.view.v1:<user.id>` (same pattern as `glr.warehouse.nameMode.v1`); if absent, `sales` when `holdsAllSalesDocumentsGrant(user)`, else `rounds`; if the person may open only one address, that address. The path passed to `canAccessPath` never carries a query string |
| Remember the view | stored value | written when the control is used and when `ShippingPage` mounts on either address |
| IR status line | step label | the stored IR row's `importStep` (already on each card), label from `importProgress/importSteps.js` |
| IR status line | ถึงแล้ว X / Y | `partialArrival(incomingIrOf(row))`, already computed in the panel |
| IR status link | target address and whether to link | `/my-orders?leg=in&deal=<ticketId>`; link only when `canAccessPath('/my-orders', user)` and `api.myIncoming.get()` (shared query key) has a row with this `ticketId` |
| Deal filter | which rows match, chip text | `String(row.ticketId) === deal`; chip shows that row's `ticketCode`. Read with `useSearchParams`; `ShippingPage.setLeg` merges into the existing params instead of replacing them |
| Delivery total line | X, Y, N% | `totalDelivered`, `totalOrdered`, `deliveryProgress`, already computed in the panel |
| Numbered request label | N | the request's `roundNo` |

**Key invariants**:
- No permission helper, route guard or backend check changes. The control only chooses between two lists the person may already open.
- Every existing `data-testid` on a moved control is kept, so current tests and the e2e walk still find them.
- The remembered pick never grants a view. If the stored address is one the person may no longer open, fall back to the one they may.

**Security model**: unchanged. The backend decides who reads and writes rounds, incoming rows, trips and delivery requests. The frontend only hides what the backend would refuse.

**Critical test scenarios**:
- Happy path: a Sales Support user opens การขนส่ง from the menu, lands on ตามงานขาย, switches to ตามรอบนำเข้า, leaves, and the menu now opens ตามรอบนำเข้า. Verifies **AC-1** to **AC-4**.
- One leg: import and a grant only employee see no control and no tabs, as today. Verifies **AC-2**, **AC-11**.
- Deal tab: a deal with the deposit received shows ออกใบขอซื้อ (IR) without opening anything; a deal with no deposit shows the grey button and its hint. Verifies **AC-5**, **AC-6**.
- Status link: a rep taps the IR status line and sees only that deal's rows with the chip; a warehouse planner sees plain text. Verifies **AC-7**, **AC-8**.
- Old links: `/fulfilment?leg=out` and `/my-orders?leg=report` open the same tab as before, with the self service lock on and off. Verifies **AC-3**, **AC-11**.
- Wording: the guard test passes, and one notification of each kind reads with the new name. Verifies **AC-10**, **AC-12**.

## Build plan

Tracer Bullet order: the thinnest visible thread first, then the wording sweep, which is wide but mechanical.

1. Replace `ShippingSwitch` with the view control inside นำของเข้า in `ShippingPage`, and make the menu entry (`AppShell.jsx`) and phone tabs (`phoneTabs.js`) read the remembered pick. Satisfies **AC-1**, **AC-2**, **AC-3**, **AC-4**.
2. Add the `deal` filter and chip to `MyOrdersPage`. Satisfies **AC-8**.
3. Rebuild the deal ส่งของ tab: IR block first and unfolded, strip as its header, status line per IR card with the link, total line and table sheet, commission weight button in the block header. Satisfies **AC-5**, **AC-6**, **AC-7**, **AC-9**, **AC-11**.
4. Rename on the frontend and in `mockApi.js`, by context, by hand (three meanings share one word, so no blind replace). Satisfies **AC-10**.
5. Rename in backend messages, notifications and staff mail text (about 83 string literals across `importrequest`, `deliverytrip`, `deliveryrequest`, `notification`, `ticket`, `deposit`, `dealquotation`, `finance`), update the tests that assert those strings, and regenerate any API digest that fails. Satisfies **AC-10**.
6. Add the source guard test with its allow list. Satisfies **AC-12**.
7. Update the Claude Design canvas boards for every role, desktop and phone, to match. Satisfies **AC-11** (the design record).

## Consequences

**Positive**:
- One row of tabs, one name per thing, and the IR button visible on the deal.
- No access rule, endpoint or stored data moves, so a rollback is a plain revert.

**Negative / tradeoffs**:
- Staff must learn three new words. The release needs a short how to mail with pictures.
- The rename touches the backend, so it needs a backend image, not only a frontend deploy. Release order: backend image first, then the frontend, in one release window, so the words do not disagree for long.
- Error message text changes. The e2e suite (`frontend/e2e-real`) and any test matching Thai text must be updated in the same change.
- Old notifications and old mails keep the old words.
- The remembered pick is per device. A person on a new phone starts from the role default.

**Neutral**:
- Two addresses remain for one page.
- Tests that assert the old Thai strings need updating in the same change.

## Follow-up

- [ ] The warehouse delivery trips feature has no scope row. `/scope` could enroll it as `existing`.
- [ ] Decide later whether "ใบกำกับภาษี" screens that say "รอบ" for the tax invoice name per round (spec 0014) read better as "คำขอส่งของ". They are included in the rename here.
