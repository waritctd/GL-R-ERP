import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { hasPermission } from '../../app/permissions.js';
import { CompactStatRow } from '../../components/common/CompactStatRow.jsx';
// FilterField (#638) for the employee select this tab passes into LeaveFilterBar as a child -- see that
// component's own comment on why a hand-rolled `<label>` here is the bug, not a shortcut.
import { FilterField, Panel } from '../../components/common/Layout.jsx';
import { StatePanel } from '../../components/common/StatePanel.jsx';
import { addDaysIso } from '../../utils/format.js';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { PHONE_PAD, PhoneCard, PhoneKv, PhoneSection } from '../../components/common/phone.jsx';
import { LeaveFilterBar } from './LeaveFilterBar.jsx';
import { LeaveReportDownload, useLeaveReport } from './LeaveReportDownload.jsx';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { PHONE_BTN, PhoneRow } from '../../components/common/phone.jsx';
import { PhoneActionBar } from '../../components/layout/PhoneShell.jsx';
import { LeaveDetailSheet, LeavePills } from './leavePhone.jsx';
import {
  formatCompactDateRange, formatDays, todayIso,
} from './leaveFormatting.js';
import { LeaveRequestsSection } from './leaveRequestTable.jsx';
import { summarizeLeaveRequests, useCancelLeave, useLeaveFilters } from './useLeaveTabState.jsx';
import { TeamQuotaSummary } from './TeamQuotaSummary.jsx';
import { UpcomingLeaveList } from './UpcomingLeaveList.jsx';

// Same forward horizon MyLeaveTab.jsx uses for its own "วันลาที่กำลังจะถึง" panel -- the team and personal
// views must not disagree about how far "coming up" reaches.
const UPCOMING_LEAVE_WINDOW_DAYS = 90;

// Bugfix (2026-08): this tab is the correctly-labelled, correctly-scoped home for what used to leak into
// MyLeaveTab.jsx's "ของฉัน" tab. See leaveSurfaceTabs.js's `team` tab entry (hasTeamMembers) for the
// visibility gate.

export function TeamLeaveTab({ user, showToast }) {
  // Empty dates by default -- same change and same reasoning as MyLeaveTab.jsx's own `initialFilters` (see its
  // comment): `to: todayIso()` made future team leave unreachable, and `from: monthStartIso()` emptied the tab
  // on the 1st of each month.
  const initialFilters = {
    from: '',
    to: '',
    employeeId: '',
    status: '',
  };
  const {
    filters, appliedFilters, hasCustomFilters, updateFilter, clearFilters, submitFilters,
  } = useLeaveFilters(initialFilters);
  const { requestCancel, cancelDialog } = useCancelLeave(showToast);
  const [expandedId, setExpandedId] = useState(null);
  const isPhone = useIsMobile();
  const [openId, setOpenId] = useState(null);
  const report = useLeaveReport('team', showToast);

  // hr/ceo see every active employee here (canViewAllLeave), so titles and copy drop the "direct reports" wording.
  const canViewAllLeave = hasPermission(user?.role, 'canViewAllLeave');

  // Shares its cache key with LeaveSurfacePage.jsx's own `teamSignalQuery` (both read
  // `queryKeys.leaveEmployees()`), so mounting this tab costs no extra request once that one has already landed
  // -- same convention ReviewQueueTab.jsx/reviewSignalQuery use for `queryKeys.leaveRequests({})`.
  const employeesQuery = useQuery({
    queryKey: queryKeys.leaveEmployees(),
    queryFn: () => api.leave.employees().then((response) => response.employees || []),
  });
  const employeeOptions = useMemo(() => employeesQuery.data ?? [], [employeesQuery.data]);
  // Same "does this actor have a team at all" signal leaveSurfaceTabs.js's `team` tab isVisible reuses
  // (hasTeamMembers) -- kept in sync deliberately: if this filter has nothing to offer beyond "ทุกคน" == "just
  // me", the tab itself is already hidden.
  const hasMultipleEmployeeOptions = employeeOptions.length > 1;

  // Unfiltered by default, this already returns exactly "me and my direct reports" for any non-hr/ceo actor
  // (LeaveService#list's own default scoping -- see this file's header comment) -- the correct team-wide data
  // the pre-fix "ของฉัน" tab used to show under the wrong label.
  const requestsQuery = useQuery({
    queryKey: queryKeys.leaveRequests(appliedFilters),
    queryFn: () => api.leave.list({
      from: appliedFilters.from,
      to: appliedFilters.to,
      status: appliedFilters.status,
      ...(appliedFilters.employeeId ? { employeeId: appliedFilters.employeeId } : {}),
    }).then((response) => response.requests || []),
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
  const requests = useMemo(() => requestsQuery.data ?? [], [requestsQuery.data]);
  const refreshing = requestsQuery.isFetching && !requestsQuery.isPending;

  // Own forward window, independent of the filter above -- see UpcomingLeaveList.jsx's own doc comment for why
  // this is a second query rather than a `.filter()` over `requests` (defect D1).
  const upcomingFrom = todayIso();
  const upcomingTo = addDaysIso(upcomingFrom, UPCOMING_LEAVE_WINDOW_DAYS);
  const upcomingQuery = useQuery({
    queryKey: queryKeys.leaveRequests({ from: upcomingFrom, to: upcomingTo }),
    queryFn: () => api.leave.list({ from: upcomingFrom, to: upcomingTo })
      .then((response) => response.requests || []),
  });
  const upcomingRequests = useMemo(() => upcomingQuery.data ?? [], [upcomingQuery.data]);

  // Stat-row parity with the other two tabs (owner ruling, 2026-08-10). The four numbers are chosen for what
  // THIS tab is for -- a manager scanning their team, not an employee tracking their own quota, so the fourth
  // slot counts PEOPLE away rather than a personal quota balance.
  const totals = useMemo(() => {
    const { submitted, approved, approvedDays } = summarizeLeaveRequests(requests);
    // Distinct employees with any non-cancelled/non-rejected leave in the visible range.
    const peopleAway = new Set(
      requests
        .filter((request) => ['SUBMITTED', 'APPROVED'].includes(request.status))
        .map((request) => request.employeeId),
    ).size;
    return { submitted, approved, approvedDays, peopleAway };
  }, [requests]);

  return (
    <>
      {isPhone ? (
        <PhoneSection title="สรุป" meta="ในช่วงที่เลือก">
          <PhoneCard className={PHONE_PAD}>
            <PhoneKv label="คำขอทั้งหมด">{requests.length}</PhoneKv>
            <PhoneKv label="รออนุมัติ">{totals.submitted}</PhoneKv>
            <PhoneKv label="อนุมัติแล้ว">{formatDays(totals.approvedDays)}</PhoneKv>
            <PhoneKv label="พนักงานที่ลา">{totals.peopleAway}</PhoneKv>
          </PhoneCard>
        </PhoneSection>
      ) : (
      <CompactStatRow
        items={[
          { key: 'total', label: 'คำขอทั้งหมด', value: requests.length, helper: 'ในช่วงที่เลือก' },
          { key: 'submitted', label: 'รออนุมัติ', value: totals.submitted, helper: 'Submitted' },
          { key: 'approved', label: 'อนุมัติแล้ว', value: totals.approved, helper: formatDays(totals.approvedDays) },
          { key: 'people', label: 'พนักงานที่ลา', value: totals.peopleAway, helper: 'อนุมัติแล้ว + รออนุมัติ' },
        ]}
      />
      )}

      <UpcomingLeaveList
        title={canViewAllLeave ? 'วันลาที่กำลังจะถึงของพนักงานทั้งหมด' : 'วันลาที่กำลังจะถึงของทีม'}
        requests={upcomingRequests}
        loading={upcomingQuery.isPending}
        showEmployee
        meta={`${UPCOMING_LEAVE_WINDOW_DAYS} วัน`}
        emptyTitle="ยังไม่มีวันลาที่กำลังจะถึง"
        emptyDescription="วันลาที่อนุมัติแล้วหรือรออนุมัติในช่วง 90 วันข้างหน้าจะแสดงที่นี่"
      />

      {/* Owner ask: "there is no summary of like how much each employee have left" -- direct reports only
       * (LeaveService#teamBalances), never the whole division. Its own query, so a slow/failed quota fetch never
       * blocks the request table below it. */}
      <TeamQuotaSummary
        title={canViewAllLeave ? 'โควตาวันลาคงเหลือของพนักงานทั้งหมด' : 'โควตาวันลาคงเหลือของทีม'}
        emptyDescription={canViewAllLeave
          ? 'โควตาวันลาคงเหลือของพนักงานแต่ละคนจะแสดงที่นี่เมื่อมีข้อมูล'
          : 'เมื่อมีพนักงานที่รายงานตรงต่อคุณ โควตาวันลาคงเหลือของแต่ละคนจะแสดงที่นี่'}
      />

      {isPhone ? (
        <>
          <PhoneSection title={canViewAllLeave ? 'ประวัติการลาพนักงานทั้งหมด' : 'ประวัติการลาของทีม'}>
            <LeaveFilterBar
              phone
              values={filters}
              onChange={updateFilter}
              onSubmit={submitFilters}
              submitDisabled={requestsQuery.isPending}
              refreshing={refreshing}
            >
              {hasMultipleEmployeeOptions ? (
                <FilterField label="พนักงาน">
                  <select value={filters.employeeId} onChange={(event) => updateFilter('employeeId', event.target.value)}>
                    <option value="">ทุกคน</option>
                    {employeeOptions.map((employee) => (
                      <option key={employee.employeeId} value={employee.employeeId}>{employee.employeeName} · {employee.employeeCode}</option>
                    ))}
                  </select>
                </FilterField>
              ) : null}
            </LeaveFilterBar>
            <PhoneCard>
              {requestsQuery.isPending ? <PhoneRow title="กำลังโหลด…" />
                : requestsQuery.isError ? <PhoneRow title="โหลดคำขอลาไม่สำเร็จ" />
                  : requests.length === 0 ? (
                    <PhoneRow
                      title={canViewAllLeave ? 'ยังไม่มีคำขอลาของพนักงาน' : 'ยังไม่มีคำขอลาของทีม'}
                      trailing={hasCustomFilters ? <Button type="button" variant="text" onClick={clearFilters}>ล้างตัวกรอง</Button> : null}
                    />
                  ) : requests.map((request) => (
                    <PhoneRow
                      key={request.id}
                      align="start"
                      onClick={() => setOpenId(request.id)}
                      title={`${request.employeeName || request.employeeCode} · ${request.leaveTypeNameTh || request.leaveTypeCode}`}
                      lines={[`${formatCompactDateRange(request.startDate, request.endDate)} · ${formatDays(request.totalDays)}`]}
                      trailing={<LeavePills request={request} />}
                    />
                  ))}
            </PhoneCard>
          </PhoneSection>
          <PhoneSection title="รายงานสรุปใบลางาน">
            <PhoneCard className={PHONE_PAD}>
              <div className="grid grid-cols-2 gap-3">
                <FilterField label="ปี">
                  <select value={report.year} onChange={(event) => report.setYear(event.target.value)}>
                    {report.yearOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select>
                </FilterField>
                <FilterField label="เดือน">
                  <select value={report.month} onChange={(event) => report.setMonth(event.target.value)}>
                    {report.monthOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select>
                </FilterField>
              </div>
              <p className="m-0 text-sm text-text-muted">ไฟล์ PDF เดียว รวมใบลาของพนักงานทุกคน</p>
            </PhoneCard>
          </PhoneSection>
          <PhoneActionBar>
            <Button type="button" variant="primary" className={PHONE_BTN} onClick={report.download} disabled={report.downloading}>
              <Icon name="fileText" size={18} />
              {report.label}
            </Button>
          </PhoneActionBar>
          {(() => {
            const open = requests.find((request) => request.id === openId) ?? upcomingRequests.find((request) => request.id === openId);
            return open ? <LeaveDetailSheet request={open} user={user} onCancel={requestCancel} onClose={() => setOpenId(null)} showToast={showToast} /> : null;
          })()}
        </>
      ) : (
        <>
      <LeaveReportDownload scope="team" showToast={showToast} />

      {/* Directly above the history table -- the one section it governs. */}
      <LeaveFilterBar
        values={filters}
        onChange={updateFilter}
        onSubmit={submitFilters}
        submitDisabled={requestsQuery.isPending}
        refreshing={refreshing}
      >
        {hasMultipleEmployeeOptions ? (
          <FilterField label="พนักงาน">
            <select value={filters.employeeId} onChange={(event) => updateFilter('employeeId', event.target.value)}>
              <option value="">ทุกคน</option>
              {employeeOptions.map((employee) => (
                <option key={employee.employeeId} value={employee.employeeId}>{employee.employeeName} · {employee.employeeCode}</option>
              ))}
            </select>
          </FilterField>
        ) : null}
      </LeaveFilterBar>

      <Panel title={canViewAllLeave ? 'ประวัติการลาพนักงานทั้งหมด' : 'ประวัติการลาของทีม'} flush>
        <LeaveRequestsSection
          requestsQuery={requestsQuery}
          rows={requests}
          hasCustomFilters={hasCustomFilters}
          onClearFilters={clearFilters}
          expandedId={expandedId}
          onToggleExpand={(id) => setExpandedId((current) => (current === id ? null : id))}
          onCancel={requestCancel}
          user={user}
          showToast={showToast}
          // Approver-side surface: drop the "waiting on ผู้จัดการ (คุณนา)" note where it names the viewer.
          viewer={user}
          summaryPrefix={(request) => `${request.employeeName || request.employeeCode} · `}
          // hr/ceo see every active employee here, so "...ที่รายงานตรงต่อคุณ" would be false for them.
          emptyState={(
            <StatePanel
              state="empty"
              title={canViewAllLeave ? 'ยังไม่มีคำขอลาของพนักงาน' : 'ยังไม่มีคำขอลาของทีม'}
              description={canViewAllLeave
                ? 'คำขอลาของพนักงานทุกคนจะแสดงที่นี่เมื่อมีการยื่น'
                : 'คำขอลาของคุณและลูกทีมที่รายงานตรงต่อคุณจะแสดงที่นี่เมื่อมีการยื่น'}
            />
          )}
        />
      </Panel>
        </>
      )}

      {cancelDialog}
    </>
  );
}
