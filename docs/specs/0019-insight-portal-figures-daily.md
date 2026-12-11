# 0019 · Portal figures on วิเคราะห์ยอดขาย refresh daily

**Status**: Assumed
**Date**: 2026-12-11
**Authorized by**: owner, during /develop ("Portal figures daily")

## Owed decision
How the portal's own figures on วิเคราะห์ยอดขาย (pipeline value, quiet share, data completeness, brands, rep activity)
become daily, given they were stored per week and computed once, Monday 06:00, for the week that had just ended.

## Assumption built on
- `AnalyticsWeeklyJob` runs every day at 06:00 Asia/Bangkok and calls `analytics.compute_week` for the CURRENT week
  (its Monday). The function already writes snapshot metrics "as of now" for the current or last week, so no migration.
- On Mondays the job first computes the week that just ended, then the new week. That freezes last week's snapshot at its
  close and completes its activity counts. Other days never recompute last week: doing so would overwrite last week's
  snapshot with today's data and erase the comparison.
- `GET /api/sales-analytics/metrics` shows the latest week that has STARTED (`week_start <= today`) and has the pipeline
  snapshot, instead of the latest ENDED week. "เทียบสัปดาห์ก่อน" therefore reads "today vs the close of last week".
  Response shape is unchanged.
- Rep activity counts (เลื่อนขั้นงาน, กิจกรรม) are the current week so far.
- The uploaded analytics file (revenue, months, commission) is unchanged: still built outside the portal and uploaded.

## Code area
`backend/.../analytics/AnalyticsWeeklyJob.java`, `backend/.../salesanalytics/SalesAnalyticsRepository.java`,
`frontend/src/features/dashboard/insight/PortalMetrics.jsx`, `insightTabs.jsx` (copy only).

## Requirements
- AC-1 The job runs daily at 06:00 Bangkok; Tue–Sun it computes only the current week.
- AC-2 On Monday it computes last week, then the current week, in that order.
- AC-3 The page shows the current week once its morning run has written the snapshot, with last week as "previous";
  never a week without the snapshot, never a future week.
- AC-4 The page no longer says the figures are computed on Mondays.

## Ratify
This decision was recorded by /develop, not deliberated. Run `/architect` to ratify it.
