# 0038. A slip says what the money is, and who the AI is issued to (request #167, board SL1)

**Date**: 2026-12-30
**Status**: Accepted (board SL1 approved 2026-12-30)

## Summary

The แนบสลิป dialog (spec 0006) takes a file, an amount, a transfer date and an optional note. It never asks whether the money is a deposit or for goods, and never asks whose name and address go on the AI (the deposit document accounting issues in Express). Sales often forget to write it in the note, so someone has to phone or LINE to ask. This spec adds both to the dialog. The look is board `SL1` on the canvas "GL&R Portal Prototype".

## Context

Read only check on production, 2026-12-30:

- 111 confirmed slips: 39 became a deposit, 72 became payment for goods.
- Of the 39 deposit slips, 10 are on a job with no issued deposit notice, and 7 more on a job whose issued notice has no address.

When accounting opens a slip, the portal picks the payment action from the job's state, not from what the sender knows.

The delivery request already asks for the tax invoice customer (spec 0014): names on the job in one tap, a search, or a new customer. The same picker is reused.

## Requirements

- **AC-1**: แนบสลิป asks ประเภทการรับเงิน first: AI เงินมัดจำ or IV ค่าสินค้า. Nothing is chosen in advance, and a slip cannot be sent without a choice.
- **AC-2**: With IV the dialog is the one of today. A slip attached from a tax invoice, or made by confirming one, is IV without being asked.
- **AC-3**: With AI the sender must pick the customer the AI is issued to: a name on the job (its customer, the quotation's buyer, the deposit notice's customer), another customer from the list, or a new one.
- **AC-4**: With AI an address is required, typed or as an attached file (JPG, PNG or PDF). A customer who has no address yet can be completed in the same dialog. The tax ID and email stay optional.
- **AC-5**: A new or completed address says สำนักงานใหญ่ or สาขา. A branch needs its 5 digit code, the head office does not.
- **AC-6**: Accounting sees the type on every slip, and on an AI slip the name, tax ID, branch and address (or the address file), with one tap to copy. The same details stay visible on the payment in การรับเงิน until the AI number is recorded.
- **AC-7**: ยืนยันรับเงิน on a slip opens the action that fits its type when the job offers it. Accounting may still choose another action.
- **AC-8**: The sender, while the slip waits, or a money recorder at any time may correct the type and the AI customer. Who changed it, and when, is kept.
- **AC-9**: Older slips show ไม่ระบุประเภท, keep working as today, and nothing is filled in for them.
- **AC-10**: The details are a copy taken when the slip is sent. A later change to the customer record does not change a slip already sent.
- **AC-11**: A slip sent again after a return starts with the type and customer of the returned one.

## Decision

- **Data**: on `sales.payment_slip`, a nullable type (`DEPOSIT` or `BALANCE`), the customer id and where it was picked from, the copied name, tax ID, branch and address, and the id of the address file. Nothing is backfilled.
- **API**: `POST` of a slip takes the new fields and the optional address file. One new endpoint corrects the type and customer. The server checks AC-1 to AC-5. The choices offered come from the same rule as the delivery request, moved to a shared place.
- **Screens**: `SlipFields` is the only form, so every place that attaches a slip gets the change. `CustomerChooser` is reused. Its new customer form gains the branch choice.
- **Address rule**: typing an address for a customer who has none also saves it on the customer record. An address already on the record is never changed from this dialog.
- **Money**: unchanged. The type is information for accounting and never records or moves money by itself.

Rejected: guessing the type from the amount or the job's stage (it is wrong when a deposit arrives late or a job has no notice), and making the note required (free text cannot be checked).

## Rollout

One slice, one migration (the next free number on `origin/develop` when it is built), a minor version. The backend and the screens go out together, because the server starts to require the type.
