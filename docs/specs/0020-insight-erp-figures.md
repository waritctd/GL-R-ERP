# 0020 · วิเคราะห์ยอดขาย computed live from the ERP

**Status**: Assumed
**Date**: 2026-12-12
**Authorized by**: owner, during /design ("build it"), on the approved prototype `ERP.dc.html`

## Owed decision
Most figures on วิเคราะห์ยอดขาย (the CEO / sales-manager landing, `?view=insight`) came from the uploaded file
(weekly reports and commission workbooks). The owner wants the figures the ERP already holds computed live from it, the
file kept only for what the ERP does not have (revenue received, commission, customers), and each figure labelled
with its source.

## Assumption built on
- New read-only endpoint `GET /api/sales-analytics/erp` (`SalesErpRepository.ErpInsightDto`). The roles match
  `/metrics`: `ceo` and `sales_manager` only (403 for every other role, 401 with no session). Plain JDBC, no migration,
  no job, no cache. It is computed on every request with an injected `Clock`.
- Money is the ex-VAT `deal_value` of `analytics.stg_deal` (V223), except deposit notices. Those show `total_payable`,
  which includes VAT, and the page says so.
- Test deals (`analytics.stg_deal.is_test`) are excluded from every figure, the import figures included. Imports with no
  deal (stock imports) are counted.
- Months and "today" are Asia/Bangkok.
- The page always shows its five tabs. The ERP panels need no file; only the file's own panels show the empty note
  "ยังไม่มีข้อมูลจากไฟล์ค่าคอม — อัปโหลดราววันที่ 25 ของทุกเดือน".

## Figure definitions
| Figure | Definition |
|---|---|
| Orders (ออเดอร์) | A deal's first `CUSTOMER_CONFIRMED` event, bucketed by its Bangkok month, value `deal_value`. A deal later cancelled (`lifecycle = CANCELLED`) is never an order. Deals entered after the fact (`pre_portal`) count as orders. |
| Quoted (เสนอราคาแล้ว) | A non-`pre_portal` deal with at least one `sales.quotation`. Every quotation counts, drafts included, because `issued_at` is NOT NULL. |
| Conversion (เสนอราคาแล้วได้ออเดอร์) | ordered ÷ quoted over the quoted deals. The median days run from the first quotation to the confirmation, for ordered deals whose confirmation is not before it. quotesPerDeal = quotations ÷ quoted deals. lostOrCancelled = quoted deals now `CLOSED_LOST` or `CANCELLED`. |
| Pipeline (งานในมือ) | Open deals (`is_open`), by stage, `deal_value`. |
| Forecast (ประมาณการ) | Σ deal_value × stage weight (table below); a stage with no weight weighs 0. |
| Money to collect (เงินรอเก็บ) | Deals with `payment_status` `CUSTOMER_CONFIRMED` (no deposit notice yet) plus `DEPOSIT_NOTICE_ISSUED` (notice issued, not paid). |
| Unpaid notices | `ISSUED` deposit notices with no `payment_receipt`; days since `issue_date`. The page lists the 5 largest; the count and total cover them all. |
| Reps | Per rep: orders this and last Bangkok month, open pipeline, money to collect (split into no notice and awaiting deposit), `deal_activity` in the last 30 days, quoted and ordered. Name: nickname, else Thai first and last name, else `#id`. |
| Brands | Tile lines of `APPROVED` quotations by `analytics.norm_brand`, top 8 by value. |
| Lost / cancelled | `lost_reason` and `cancel_reason` counts and values. |
| Top deals | Open project-headline deals (`is_project_headline`) by value, top 5. |
| Designers | Trimmed `designer_name`: deals, open value, ordered value, top 6; plus open deals with a designer, out of all open deals. |
| Imports | `import_request` not `SUPERSEDED`, with a step: count per step, and the average days since the step was reached (falling back to issue date, then creation date). No average for `RECEIVED`. The page marks an average above 45 days red. |
| Waiting brands | Imports at `CONTACTED` / `ORDERED` by brand, with the oldest in days. |
| ควรดูวันนี้ | Computed in the browser from the response: the largest unpaid notice; confirmed orders with no notice; imports at `ORDERED` (count, average days, the three oldest brands); the lowest conversion among reps with 10 or more quoted deals, shown only when at least two reps qualify. |

## Stage weights (`SalesErpRepository.STAGE_WEIGHTS`)
| Stage | Weight |
|---|---|
| LEAD_APPROACH, PRESENTATION | 5% |
| SPEC_APPROVED | 10% |
| QUOTE_DESIGN_SIDE | 20% |
| QUOTE_OWNER, OWNER_SIGNOFF, AWAITING_BUYER | 30% |
| QUOTE_BUYER, NEGOTIATION | 40% |
| ORDER_RECEIVED and every later stage | 90% |

The page groups the stages into the prototype's five rows by stage number: 1–3, 4, 5–7, 8–9, and 10 onwards.

## Page
- Five tabs: ภาพรวม, ทีมขาย, งานในมือ, เก็บเงินและนำเข้า (`?tab=ops`), ลูกค้าและค่าคอมมิชชัน.
- Every ERP panel carries an "ERP" chip, and the file's panels carry "ไฟล์ค่าคอม". The header explains both sources: the
  ERP is computed when the page loads, and the file runs "ถึง <last month in the file>".
- ทีมขาย joins the two file lines on each rep card (revenue and commission over 12 months) by exact trimmed name, as in
  spec 0018, and shows "—" when no name matches.
- Removed, because they rested on the weekly reports: the file headline, ควรดูสัปดาห์นี้, the team summary and per-rep
  table, the recommendations, and the file's pipeline-by-rep, forecast-accuracy, pipeline-quality, top deals, designers and
  time-use panels. The portal brand table is replaced by the ERP brands.

## Code area
`backend/.../salesanalytics/SalesErpRepository.java`, `SalesAnalyticsService.java`, `SalesAnalyticsController.java`;
`frontend/src/features/dashboard/SalesInsights.jsx`, `insight/erpPanels.jsx`, `insight/erpFormat.js`,
`insight/insightTabs.jsx`; the `salesAnalytics.erp` API wiring and its mock.
