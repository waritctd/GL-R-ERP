# 0018 · วิเคราะห์ยอดขาย in four tabs

**Status**: Assumed
**Date**: 2026-12-11
**Authorized by**: waritctd, during /develop (prototype approved: https://claude.ai/artifact/SA9yRnfgTcxYXZobcVNsra)

## Owed decision

The prototype reorganises the page around questions instead of data sources, and it mixes figures from the two
sources the page reads: the uploaded snapshot (`/api/sales-analytics/snapshot`, keyed by rep **name**) and the
weekly portal metrics (`/api/sales-analytics/metrics`, keyed by `rep=<employee_id>` with a name `label`). Three
things in the drawing have no source at all today. Which values to show, how to join the two sources, and what
to drop were not decided anywhere.

## Assumption built on

Frontend only. No endpoint, DTO, permission or schema changes. Every value below comes from a response the page
already loads.

- **Tabs.** ภาพรวม (default) · ทีมขาย · งานในมือ · ลูกค้าและค่าคอมมิชชัน, in the URL as `?tab=team|pipe|cust`
  (absent = ภาพรวม), the same for CEO and sales manager. This replaces the per role section order
  (`SECTION_ORDER`) and the section chips.
- **Headline figures (ภาพรวม).** (1) The month in progress from `K.now`: received so far / sum of forecasts, only
  over reps who reported a received figure (as `NowDetail` already does); with no `K.now`, the latest closed
  month's revenue and its change on the month before. (2) `K.t12_total` with the quarter change `K.quarter.chg`.
  (3) `pipeline_value_dedup` with its change on the week before. (4) `pipeline_stale_share`, plus an approximate
  baht value = share × `pipeline_value_dedup`, labelled "ราว".
- **ควรดูสัปดาห์นี้.** The existing findings (`buildFindings`) plus one from `pipeline_stale_share` when the portal
  has a week, red items first, then amber, then grey, keeping each group's own order. Each item links to the tab
  that holds its detail. Not ranked by baht value as the drawing said: the items mix baht, percent and counts.
- **Monthly chart.** The existing month columns; each column also draws the same month a year earlier when the
  snapshot has it (`monthly_total[i-12]`). Under it, the selected month's revenue, its year on year change and
  "ดูรายละเอียดเดือนนี้", which opens the existing month detail (closed by default).
- **Join of the two sources.** A portal rep row joins a snapshot rep when its `label`, trimmed, equals the
  snapshot's `rep` name. No match prints "—". No fuzzy matching. Cost if wrong: a rep's quiet share and data
  completeness show "—" instead of a number; nothing else changes.
- **เรื่องที่ควรคุย flags** (per rep): quarter change at or below −10%; forecast accuracy (`K.fc.by_rep`)
  outside 85–115% (the band the page already uses); quiet share above 50%; data completeness below 50%;
  weekly report missing more than 3 weeks (`coverage.stale_wk > 3`, the rule the page already uses).
- **Dropped from the drawing for now** (no source today): the link to the sales board filtered to quiet deals
  (the board has no such filter), "เคลื่อนไหวล่าสุด" on the 10 largest deals (top deals come from the snapshot,
  quiet status from the portal, by different keys), and quiet value in baht per rep (the metric is a share only).
- **Nothing removed.** Every existing panel stays reachable: per rep detail tables under "ตารางรายละเอียด" in
  ทีมขาย, the month detail behind its button, recommendations and data notes on ภาพรวม.

## Code area

`frontend/src/features/dashboard/SalesInsights.jsx`, `frontend/src/features/dashboard/insight/*`,
`frontend/src/features/dashboard/InsightSwitch.jsx` (drops `tab` when leaving the view).

## Requirements

- AC-1: Four tabs; ภาพรวม is selected with no `?tab`; `?tab=team` opens ทีมขาย; clicking a tab changes the URL.
- AC-2: ภาพรวม shows the four headline figures from the sources above, "—" for a missing one, never NaN.
- AC-3: ควรดูสัปดาห์นี้ lists red items before amber before grey, and each item's link opens its tab.
- AC-4: The month detail is closed until "ดูรายละเอียดเดือนนี้" is pressed, and follows the selected month.
- AC-5: ทีมขาย has one row per snapshot rep, sorted by 12 month revenue, joining portal figures by exact name.
- AC-6: งานในมือ holds the 10 largest deals, quoting by brand and data completeness; ลูกค้าและค่าคอมมิชชัน holds
  customers and commission.
- AC-7: The failed data checks banner shows above the tab content on every tab.

## Ratify

This decision was recorded by /develop, not deliberated. Run `/architect sales insights tabs` to deliberate and
ratify it. Until then it stays flagged as an owed decision; it does not block marking the feature `done`.
