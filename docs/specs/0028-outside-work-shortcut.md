# 0028. งานนอกระบบ shortcut for Sales Support (request #144)

**Date**: 2026-12-19
**Status**: Proposed

## Summary

Sales Support want a quick way to put work done outside the portal into the portal and send it on to the warehouse and to the person who issues tax invoices. Most of this already exists: "ขอออกใบกำกับ / ส่งของ" on เอกสารขาย can open a new งาน marked "สั่งซื้อแล้ว" (this skips steps 1 to 10). It then opens the step 11 sheet, where files can be attached. The reporter cannot see that button because the screen shows it only to the `sales` role and she is `sales_manager`. The backend already lets her do this. We recommend fixing that gate today (one line), then two small follow ups, each only after Ploy rules on it.

## Context

Request #144 (FEATURE, DEALS, impact DAILY, from the reporter, 2026-12-17) asks for:

1. A shortcut button that opens a งาน for work outside the portal, skipping steps 1 to 10.
2. The งาน starts at step 11 with the same fields as "คำขอออกใบกำกับ/ส่งของ", plus file attachments (the delivery note and a tax invoice already issued outside).
3. After step 11 is saved, the work goes to two queues at once: step 12 ตรวจรอบ (warehouse) and step 13 ออกใบกำกับภาษี (the invoice issuer). The issuer opens the files, types the IV number and confirms.

The cases she names: delivery and tax invoice already done outside the portal, cutting charges (ค่าตัด), transport charges (ค่ารถ), mosaic and tap items, goods ordered before the portal and still waiting to ship, and collections with no quotation.

The step numbers match the job path (`JobPathBuilder.DEFS`, mirrored in `mockApi.js` `MOCK_JOB_PATH`): 11 = ขอส่งของเป็นรอบ (`round-request`), 12 = ตรวจรอบ ลงวันที่ส่ง (`round-check`), 13 = ออกใบกำกับภาษี (`tax-invoice`).

### What the other three Sales Support staff use today

Prod (read only, 2026-12-19): all four Sales Support staff hold the same grants (CREATE_QUOTATION, ISSUE_BILLING_NOTE, ISSUE_TAX_INVOICE, MANAGE_ALL_SALES_DOCUMENTS, READ_ALL_SALES). Their roles differ, because the role comes from division and position (`DivisionAccessPolicy.roleFor`):

Three of them get the `sales` role (two from the sales division, one from another division through the CREATE_QUOTATION grant). The one who reported #144 holds a manager title in the sales division, so her role is `sales_manager`.

The path the other three use already does almost everything #144 asks for:

1. เอกสารขาย, button **ขอออกใบกำกับ / ส่งของ** (`QuotationListPage.jsx`), then `DealPickSheet`, "สร้างงานใหม่".
2. `TicketCreateModal` opens with `initialStartStage="PROCUREMENT"` (สั่งซื้อแล้ว). The backend (`TicketService.createDeal`) starts the งาน at PROCUREMENT and marks it pre portal (`becomePrePortal`). Steps 1 to 10 are skipped, and any deposit paid outside becomes one PRE_PORTAL receipt.
3. The page then goes to `/tickets/:id?tab=ship&request=open`, which is the step 11 sheet (`DeliveryRequestSheet`), with "แนบไฟล์เพิ่ม" for any number of files (up to the per request limit).
4. "ส่งให้คลัง" sends it to step 12. The warehouse forwards it to the invoice issuers (step 13). The issuer attaches the IV file, types the number, date and total, and confirms (`DeliveryRequestService.confirmInvoice`).

**Why the reporter has nothing:** that button is gated by `ROLE_PERMISSIONS.canCreateTickets`, which is `['sales']` (`frontend/src/api/routes.js`). The backend gates are wider and already include her:

- creating the งาน: `DealEntryAccess.canEnterDeal` (sales, sales_manager, or the CREATE_QUOTATION grant);
- starting at สั่งซื้อแล้ว: `requireStageWriteAccess` (sales_manager passes);
- writing delivery requests: `TicketService.canWriteDeliveryRounds` (owner, keyer, sales manager, the all sales documents grant).

Every user who passes the step 11 write rule (role `sales`, or a sales or sales_manager holding MANAGE_ALL_SALES_DOCUMENTS, which the frontend already reads with `holdsAllSalesDocumentsGrant` in `dealOwnership.js`) also passes the create gate. So **a one line access fix solves point 1 and point 2 of #144 for the reporter**, as long as the button follows the step 11 rule, not the wider create rule.

### What the existing path does not cover

- **Point 3, two queues at once.** Rounds move in a line: DRAFT → SENT → (warehouse) FORWARDED → (issuer) INVOICED. `confirmInvoice` refuses anything that is not FORWARDED. So the issuer waits for the warehouse even when the invoice was already issued outside.
- **Reusing the attached IV.** `confirmInvoice` requires an invoice file attached by the issuer since the latest forward (`invoiceFileIdSinceForward`). A file Sales Support attached at step 11 does not count, so the issuer has to download it and upload it again.
- **No quotation.** A round needs an approved quotation (`startBlockedReason`: "ต้องมีใบเสนอราคาที่อนุมัติแล้ว"). The invoice cap (`payableBeforeCredits`), the money track and commission all read the quotation. ค่าตัด, ค่ารถ and "collections with no quotation" therefore still need a quick quotation (the sheet already links "สร้างใบเสนอราคา").

## Requirements

**User stories**:
- As the Sales Support member whose role is `sales_manager`, I want the same "ขอออกใบกำกับ / ส่งของ" button the other three have, so that I can bring outside work into the portal myself.
- As the tax invoice issuer, when the invoice was already issued outside, I want to use the file Sales Support attached and only type the IV number, so that I do not download and upload the same PDF.
- As Sales Support, when the invoice was already issued outside, I want the issuer to get the work without waiting for the warehouse check, so that the invoice record is not held up by the shipping check.

**Acceptance criteria**:
- **AC-1**: The button "ขอออกใบกำกับ / ส่งของ" on เอกสารขาย (phone and desktop) shows exactly to the people who can also send the step 11 sheet: role `sales`, or a `sales` / `sales_manager` holding MANAGE_ALL_SALES_DOCUMENTS (the step 11 write rule, `TicketService.canWriteDeliveryRounds`). A plain `sales_manager`, or another role holding only CREATE_QUOTATION, does not see it, so the button never leads to a 403 at step 11.
- **AC-2**: From that button the reporter can create a new งาน at สั่งซื้อแล้ว (with deposit paid outside, if any), land on the step 11 sheet, attach files and send it to the warehouse. Prod behaviour for the other three is unchanged.
- **AC-3** (slice 2, after ruling Q2): On a round the issuer may pick a PDF that is already attached to the round ("ใช้ไฟล์ที่แนบมา") as the invoice file. The same PDF read (`TaxInvoicePdfReader`) and the same checks run as for an upload. Confirm then works as today (number, date, total, duplicate number refused, cap ±฿1).
- **AC-4** (slice 3, after ruling Q3): When Sales Support ticks "ออกใบกำกับนอกระบบแล้ว" on the step 11 sheet, sending the round notifies the issuers at once, and the issuer may confirm it while the warehouse check is still open. The warehouse check (date, send back) still happens and is recorded on its own. A round sent back by the warehouse after the invoice was confirmed keeps its invoice; the issuer voids it with the existing void flow if needed.
- **AC-5**: Nothing in this spec creates a round without an approved quotation (unless ruling Q4 says otherwise, which would be its own spec).

## Options considered

### Option 1: Access fix only

Change the button gate in `QuotationListPage.jsx` from `ROLE_PERMISSIONS.canCreateTickets.includes(user?.role)` to `user?.role === 'sales' || holdsAllSalesDocumentsGrant(user)` (the step 11 write rule; every such user also passes `DealEntryAccess`). The reporter gets the exact path the other three use today.

**Pros**: one line, no backend change, no migration, ships today, easy to roll back. Gives her parity, which is what the request title asks for ("not available to me").
**Cons**: the step 13 issuer still waits for step 12, and still uploads the IV file again.

### Option 2: Access fix now, then two small follow ups behind rulings (recommended)

Option 1 today. Then, only after Ploy rules: (a) the issuer can choose a file already attached to the round as the IV file; (b) an "ออกใบกำกับนอกระบบแล้ว" tick that lets step 13 run alongside step 12 for that round only.

**Pros**: each step is small, ships on its own and rolls back on its own (Ploy's "most flexible" rule). (a) needs no schema change. (b) is limited to rounds the rep marks, so the normal flow is untouched.
**Cons**: (b) changes the round state machine (a confirmed invoice before the warehouse check) and needs one column plus queue and bell changes. The warehouse, issuer and ship screens all read the status.

### Option 3: A separate "งานนอกระบบ" form

One new screen creates the งาน, a round with no quotation, the files and both queues in one go.

**Pros**: fewest taps for this exact case.
**Cons**: a second way to make งาน and rounds. A round with no quotation breaks the invoice cap, the money track, the commission link and every report that reads quotation lines. It is the largest change and the hardest to roll back. It also duplicates a path that already works.

## Decision

**Chosen option**: Option 2. Ship the one line access fix now. Build slice 2 (reuse the attached IV) and slice 3 (parallel 12 and 13) only after Ploy answers Q2 and Q3.

**Implementation skills**: none beyond the repo conventions (`frontend/AGENTS.md`, `backend/AGENTS.md`).

## Rationale

The request reads like a new feature, but most of it exists and only a screen gate hides it from the reporter. The backend already trusts her for every step. Fixing the gate is the smallest change that fully solves her daily problem, and it carries no money or data risk.

The two real gaps (the issuer uploads the file again, and the issuer waits for the warehouse) are separate and smaller than a new screen. Building them as their own slices keeps each one easy to roll back. Slice 3 changes who acts first on a round, which touches the warehouse lane and the ship gate ("คลังส่งของหลังมีใบกำกับ"), so it needs Ploy's ruling before anyone builds it.

A งาน with no quotation is left out on purpose. The invoice cap, deposit, money track and commission all hang off quotation lines, so a quick quotation (ค่าตัด or ค่ารถ as a line) keeps every downstream number correct. If Ploy wants quotation free collections, that is its own spec.

## Feature design

**Slice 1 (access fix)**: in `frontend/src/features/quotations/QuotationListPage.jsx`, `const canRequestInvoice = ...` becomes `user?.role === 'sales' || holdsAllSalesDocumentsGrant(user)`. A first draft used `canCreateDealQuotationStandalone(user)` (the create gate). The real app walk showed a plain `sales_manager` could then create a งาน and hit 403 at step 11, so the gate follows the narrower step 11 write rule. Backend unchanged, `mockApi.js` unchanged (no endpoint change). `ROLE_PERMISSIONS.canCreateTickets` stays `['sales']` (the "+ สร้างงาน" on the งาน lists is out of scope).

**Slice 2 (reuse an attached file as the IV), sketch**:
- `POST /api/delivery-requests/{rid}/invoice-file/from-attachment` with `{ attachmentId }`. Issuer only (`requireIssuer`), round FORWARDED (or SENT when slice 3 marks it), the attachment must belong to this round and be a PDF. It runs the same `checkInvoiceFile` read as an upload, then records it the way `attachInvoiceFile` does (a copy of the row, so the rep's file stays as it was).
- UI: in `TaxInvoiceStep.jsx`, when the round has PDF attachments, a "ใช้ไฟล์ที่แนบมา" list above the upload button.
- Add to `hrApi.js` and `mockApi.js`, regenerate the `docs/api/` digests.

**Slice 3 (parallel 12 and 13), sketch**:
- Migration (next number on `origin/develop`): `delivery_request.invoiced_outside boolean not null default false`, plus `warehouse_checked_at timestamptz null` so the warehouse check no longer has to be shown by status alone.
- `send`: when `invoicedOutside`, notify the issuers too (as `forward` does today).
- `confirmInvoice`: accept SENT when `invoiced_outside` is true. The status then goes to INVOICED. The warehouse queue keeps listing it until `warehouse_checked_at` is set.
- `forward` and `sendBack` on an `invoiced_outside` round: they set `warehouse_checked_at` (forward) or return it to the rep (send back; if it is already invoiced, the invoice stays and the issuer can void it).
- Invoice queue, warehouse queue, ship board and job path (`JobPathBuilder`) must show steps 12 and 13 as two separate ticks for these rounds.

**Security model**: unchanged roles. Slice 1 widens only a screen gate up to what the backend already allows (`DealEntryAccess`, `canWriteDeliveryRounds`). Slice 2 is issuer only. Slice 3 adds no new actor.

**Critical test scenarios**:
- Slice 1: render `QuotationListPage`. The button shows for a `sales_manager` with MANAGE_ALL_SALES_DOCUMENTS, and is hidden for a plain `sales_manager`, for `account`, and for `account` with CREATE_QUOTATION. Verifies **AC-1**. Add the case to the existing `QuotationListPage` test file rather than a new file.
- Slice 1 real app walk: sign in as a made up `sales_manager`, create a สั่งซื้อแล้ว งาน, send step 11 with a file. Verifies **AC-2**.
- Slice 2: an attachment from another round is refused (404 or 409); a non PDF is refused. Verifies **AC-3**.
- Slice 3: an unmarked round still refuses confirm while SENT. Verifies **AC-4**.

## Build plan

Tracer Bullet, one slice at a time, each shown working in the real app before the next.

1. Slice 1: the one line gate change, plus the revised test. Satisfies **AC-1**, **AC-2**. Patch release, frontend only, no migration.
2. Slice 2 (after Q2): endpoint, service method, `TaxInvoiceStep` list, API twins and digests. Satisfies **AC-3**.
3. Slice 3 (after Q3): migration, `send` / `confirmInvoice` / `forward` / `sendBack` changes, the queues and the job path. Satisfies **AC-4**.

## Consequences

**Positive**: the reporter gets parity today with no backend risk. The later slices remove a download and upload and a wait, only where it helps.

**Negative / tradeoffs**: until slice 3, an outside invoice still waits for the warehouse check. Quotation free collections stay out (AC-5).

**Neutral**: slice 1 shows the button to anyone holding MANAGE_ALL_SALES_DOCUMENTS on a sales role. A plain `sales_manager` still has no button, because the backend would refuse their step 11.

## Questions only Ploy can answer

- **Q1**: Ship slice 1 (the reporter sees "ขอออกใบกำกับ / ส่งของ" on เอกสารขาย) as a patch now? Recommended: yes.
- **Q2** (decided 2026-12-19: yes, built in slice 2): For an IV issued outside, may the issuer use the PDF Sales Support attached instead of uploading it again (slice 2)? Recommended: yes.
- **Q3** (decided 2026-12-19: yes, the invoice stays; built in slice 3 as: a ticked request goes straight to the issuer, the warehouse check is its own tick, shipping waits for it): For a round marked "ออกใบกำกับนอกระบบแล้ว", may step 13 be confirmed before the warehouse finishes step 12 (slice 3)? If the warehouse then sends it back, should the confirmed invoice stay (recommended), or be voided automatically?
- **Q4**: ค่าตัด, ค่ารถ and "collections with no quotation": keep needing a quick quotation (recommended, keeps cap, money and commission right), or do you want a quotation free round (its own spec)?
- **Q5**: Who should own a งาน that Sales Support opens this way? Today เจ้าของงาน defaults to whoever creates it, and the rep only becomes owner if Sales Support picks them under the details. Recommended: keep the default but show เจ้าของงาน open (not folded) when the start is สั่งซื้อแล้ว, so the rep who sold it gets the งาน and its commission link.

## Follow-up

- [ ] After Q1: build slice 1, real app walk, hand the develop SHA to the deployer (patch, frontend only, no migration).
- [ ] After Q2 and Q3: move slices 2 and 3 to /develop.
- [ ] Canvas board for slices 1 to 3 on the GL&R Portal Prototype canvas (made up data).
