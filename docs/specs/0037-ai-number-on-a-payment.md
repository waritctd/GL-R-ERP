# 0037. An AI number on money received without a notice (request #165, board RA1)

**Date**: 2026-12-30
**Status**: Accepted (board RA1 approved 2026-12-30)

## Summary

Spec 0015 (AC-13) lets a deposit notice or a remaining balance notice hold the Express AI number, its date and its file. Money that arrives without a notice only gets the "ทำใน Express แล้ว" tick, so there is nowhere to attach the AI document. This spec lets the payment itself hold the same three things. The look is board `RA1` on the canvas "GL&R Portal Prototype".

## Context

Read only check on production, 2026-12-29: 34 of 136 received payments have neither an issued notice nor a tax invoice, 13 of them recorded since 2026-12-22. 32 of the 34 carry the tick.

The payment already has `express_doc_no` and `receipt_ref`. Neither fits. Both take part in the Express upload's duplicate matching and unique indexes, while an AI number may repeat across jobs with a warning only (owner ruling 2026-12-15).

## Requirements

- **AC-1**: A received payment with no issued notice and no tax invoice can hold an AI number, a date and an optional file. The dialog, limits and "already in another job" warning are the ones used on a notice.
- **AC-2**: การรับเงิน shows บันทึกเลข AI / IV on such a row. After saving, the row shows the AI number, opens the file, and counts as ออกเอกสารแล้ว. The Excel export shows the same number.
- **AC-3**: The เงิน tab of the job shows ใส่เลข AI on the payment, then the number, the date, ดูไฟล์ AI and แก้ AI.
- **AC-4**: The people who may do this are the ones who may on a notice: the `account` role, or a holder of `MANAGE_ALL_SALES_DOCUMENTS`. The server decides.
- **AC-5**: A tax invoice wins over an AI number. A number on an issued notice wins over the payment's own. The payment's number is never deleted by issuing a notice later.
- **AC-6**: The job search finds a job by the payment's AI number, and the job path marks the AI step as done.
- **AC-7**: Who recorded, changed or cleared the number, and when, is kept.
- **AC-8**: The existing ticks stay and still count as done. A ticked payment can get a number later.

## Decision

- **Data**: `ai_number`, `ai_date` and `ai_attachment_id` on `sales.payment_receipt_all`, then re-create the `sales.payment_receipt` view (see the note in V310). `sales.notice_ai_event.notice_kind` also accepts `RECEIPT`. Nothing is backfilled.
- **API**: `PUT /api/payment-receipts/{id}/ai`, same body and answer shape as the two notice endpoints, in `NoticeAiService`. It refuses a first number on a payment that has an issued notice or tax invoice; a saved one stays editable.
- **Reads to extend**: the receipt rows in `SalesDocumentsRepository`, `PaymentReceiptDto`, the job search in `TicketRepository`, the AI step in `JobPathRepository`, the other jobs warning in `NoticeAiService`.
- **Screens**: reuse `NoticeAiLine` and `NoticeAiDialog` with a third kind, `receipt`.

Rejected: creating a notice after the money came in, only to hold the number (a customer document nobody asked for), and reusing `express_doc_no` (it would refuse a repeated number and disturb the Express upload).

## Rollout

One slice, one migration, a minor version. An older build ignores the new columns.
