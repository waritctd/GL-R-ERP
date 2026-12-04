# 0011. Payment-term reminders

**Date**: 2026-12-04

Overdue balances already show on account's list, but nothing told anyone.

## Rules
- Due date and amount owing follow the existing overdue rule (`TicketRepository.paymentOverduePredicate`): quotation
  terms plus the date of full delivery, Asia/Bangkok. Lost or cancelled deals and unpaid deposit notices are skipped.
- On the due date: a bell "ครบกำหนดชำระวันนี้" to the deal's rep and to account.
- After it: one bell "เกินกำหนดชำระ" to the same people. A balance already overdue at release gets this once.
- In-app only. No email.
- `PaymentReminderJob` runs hourly from 08:30 to 23:30. A notice is never repeated, so no table or setting is needed.
