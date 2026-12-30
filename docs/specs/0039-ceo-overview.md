# 0039. ภาพรวมผู้บริหาร that says what needs attention

**Date**: 2026-12-30
**Status**: Accepted

## Summary

The CEO's landing page showed totals without saying whether they were good or bad. This spec sets each headline figure against something (the team's own forecast, the same days of last month, the due date), puts what differs from normal in one list, and gives each sales rep one row. It adds one read-only endpoint, `GET /api/dashboard/ceo`, and one migration (V315) that widens what counts as a test งาน. The drawing is boards CE1 (desktop) and CE2 (phone) on the design canvas.

## Context

The page read the dashboard summary and the team overview. The live sales figures of วิเคราะห์ยอดขาย (spec 0020) already held orders, pipeline and conversion but were one tab away. Nothing served the age of receivables, cash by month, or the money expected week by week.

## Requirements

- **AC-1**: The four headline figures are เงินรับแล้ว, ออเดอร์ใหม่, ค้างรับทั้งหมด and งานในมือ. Cash is measured against the team's forecast for the month, with a mark for where today should be. Orders and cash are compared with the same days of last month.
- **AC-2**: The ages of receivables add up to ค้างรับทั้งหมด, and a งาน is overdue by the one rule the ticket list uses.
- **AC-3**: ควรดูวันนี้ lists only what differs from normal, and each line opens the place to act.
- **AC-4**: Decisions waiting for the CEO show how long they have waited and, where one is recorded, the amount.
- **AC-5**: A งาน worth 0 to 1 baht is a test entry and is left out of the counts, totals and lists here and in วิเคราะห์ยอดขาย, as a งาน flagged or named as a test already is. The rule lives in `analytics.stg_deal.is_test`. A งาน with no value entered yet is real and stays. `analytics.test_deal` with `is_test = false` overrides the rule. ค้างรับทั้งหมด here can therefore be lower than คงค้างรวม on /finance, which keeps every งาน. The weekly figures follow from the next morning's run; past weeks are not recomputed. Decisions waiting are actions, not insights, so none is hidden.
- **AC-6**: Only the CEO can call the endpoint.
- **AC-7**: A panel whose source fails says so, and the rest of the page keeps working. A month before the first recorded order or the money cutoff shows a dash, never 0.

## Not shown, because it is not recorded

Last month's conversion rate, the pipeline at the start of the month, commission payout amounts before approval, and the next delivery date.
