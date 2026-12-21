# 0022. รหัสลูกค้า on each คำขอส่งของ

**Date**: 2026-12-14
**Status**: In Progress

## Summary

Each คำขอส่งของ (`sales.delivery_request`) can carry the accounting customer code (รหัสลูกค้า) from the register `customers.accounting_code` (V279). The code is optional everywhere and never blocks or warns. Sales pick it, change it or clear it. The warehouse manager and Sales Support can also create a new code in the register. Everyone else sees it read only. Until now the code lived as free text in the request's note ("รหัสลูกค้า T0412"). Migration V280 copies those into the new column.

## Owner rulings

- The code lives on each delivery request, not on the job or the customer.
- It is optional in every status and on every screen. An empty code is neutral: "ยังไม่ระบุ · ไม่บังคับ", never a warning, and sending a request never waits for it.
- The job's sales owner (whoever may edit or send its delivery requests: `TicketService#canWriteDeliveryRounds`) may pick, change or clear the code **in any status**: draft, sent, returned, forwarded, invoiced and delivered. No status check stands in the way. This includes setting a code on a request that already has its tax invoice (owner confirmation of 2026-12-14). Sales cannot create a new register code.
- The warehouse manager and Sales Support may pick, change, clear and **create** codes at any time, including after the invoice.
- Everyone else (plain warehouse staff, the invoice issuer without another right, account, import) sees the code and cannot change it.
- The backend decides. The mock API mirrors the rules only.

## Who is who

- **Warehouse manager**: `WarehouseStaff.isPlanner(actor, employees)`. An active warehouse person whose position starts with "ผู้จัดการ". If nobody holds that title, every warehouse person counts (the existing trip planner rule). The warehouse never sees drafts, so the manager's rights start once a request is sent.
- **Sales Support**: `EmployeeAuthRepository.canManageAllSalesDocuments(actor)`. Role `sales` or `sales_manager` with a live `MANAGE_ALL_SALES_DOCUMENTS` grant.
- **Sales owner**: `TicketService#canWriteDeliveryRounds`. CEO roles, or the job's owner or keyer in a sales role, or a Sales Support holder. The CEO may therefore set a code but cannot create one.

## Data (V280)

- `sales.delivery_request.customer_code` VARCHAR(20), FK to `customers.accounting_code(code)`, with a partial index. `customer_code_set_by` (FK `hr.employee`) and `customer_code_set_at`.
- `customers.accounting_code` gains `branch` and `created_by`.
- Backfill: the first `รหัสลูกค้า <code>` in a request's note, matched exactly, then case-insensitively where only one register row matches. The note itself is untouched. Backfilled rows have no setter or time.
- History: each change adds one `sales.ticket_event` row of kind `DELIVERY_CUSTOMER_CODE_SET`, message "คำขอส่งของ ครั้งที่ N · รหัสลูกค้า OLD → NEW" (ไม่ระบุ for none). No notification.

## API

- `RoundDto` gains `customerCode`, `customerCodeName` (the register name), `customerCodeSetByName`, `customerCodeSetAt`, `canEditCustomerCode`, `canCreateCustomerCode`.
- `GET /api/delivery-requests/{rid}/customer-code-options?q=` returns `{ suggested, used, matches, canCreate }`. `used` lists the codes this customer used on other requests, with a count and the last date. "This customer" means the request's tax invoice customer, else the job's customer. `matches` lists up to 20 register rows: with `q`, by code, name or tax id; without it, rows with the same tax id or a name holding the customer's first name word. `suggested` is the code set most recently on another request for this customer, else the customer's own `customer_code`. Needs edit rights.
- `PATCH /api/delivery-requests/{rid}/customer-code` with body `{ customerCode }` (null or blank clears) returns `{ round }`. Works in any status. An unknown code returns 400 "ไม่พบรหัสลูกค้า X ในทะเบียน".
- `POST /api/delivery-requests/{rid}/customer-codes` with body `{ code, name, taxId?, branch?, apply? }` returns `{ code, round }`. Only the warehouse manager and Sales Support may call it; anyone else gets 403. Values are trimmed and the code is kept as typed. A code that already exists, compared case-insensitively, returns 409 "รหัส X มีอยู่แล้ว เลือกจากรายการแทน". `apply: true` also sets the new code on the request.
- Create draft (`POST /api/tickets/{id}/delivery-requests`) and send (`POST /api/delivery-requests/{rid}/send`) accept an optional `customerCode`.

## Screens

- On every request in the job's ส่งของ tab and in the warehouse view, a line reads `รหัสลูกค้า <code> <register name> · <who> ระบุ <date, Buddhist era>`. A button "เปลี่ยนรหัส" appears when the viewer may edit. With no code the line reads `รหัสลูกค้า ยังไม่ระบุ ไม่บังคับ`, with "เลือกรหัสลูกค้า" for an editor.
- The picker uses the shared Modal, so it is a dialog on desktop and a bottom sheet on a phone. It has the search box "ค้นหาจากรหัส ชื่อ หรือเลขผู้เสียภาษี" and two sections, "รหัสที่ลูกค้ารายนี้เคยใช้" and "รหัสอื่นในทะเบียนที่ชื่อใกล้เคียง". The buttons are "บันทึกรหัสลูกค้า", "ไม่ระบุรหัส" (clears) and "ยกเลิก". "สร้างรหัสใหม่" shows only when the server says the viewer may create. Its form asks for รหัสลูกค้า and ชื่อตามทะเบียนบัญชี (required) and เลขผู้เสียภาษี and สาขา (optional). Its submit button is "สร้างรหัสและใช้กับคำขอนี้".
- The send form has an optional "รหัสลูกค้า · ไม่บังคับ" select, prefilled with the suggestion and hinted "ไม่แน่ใจ เว้นว่างได้". It offers only register codes, so it can never stop a request going out.
- The job history labels the event "ระบุรหัสลูกค้าของคำขอส่งของ".

## Decisions made in the build

- The code is stored as the register spells it. A typed code resolves case-insensitively to the register's own row.
- "Similar name" is the first word of the customer name after removing company words (บริษัท, จำกัด, หจก. and so on), or the same tax id. The database has no fuzzy matching extension.
- A code sent on create draft is applied only to a newly made draft, never to an existing open one returned by the same call.
- The code is not added to the shipping report or the invoice queue. It shows on the request itself and on the round page (`RoundDto`).
