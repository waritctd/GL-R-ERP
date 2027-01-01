import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { DataTable } from '../../components/common/DataTable.jsx';
import { EmptyState } from '../../components/common/EmptyState.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { Tabs } from '../../components/common/Tabs.jsx';
import { actionLabel, actionTone } from './actionLabels.js';
import { deviceLabel } from './deviceLabel.js';
import { ThaiDateInput } from '../../components/common/ThaiDateInput.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { ActivityLogPhone } from './ActivityLogPhone.jsx';

/** Admin-only view of who did what in the portal (การดำเนินการ), and of system errors and background jobs. */

// Tabs.jsx's contract is `items: [{ id, label, ... }]`, not `value` — see PR for the incident this fixed.
// Exported so ActivityLogPage.test.jsx can drive its tab-switch test off the real array instead of a hardcoded
// label list.
export const TABS = [
  { id: 'actions', label: 'การดำเนินการ' },
  { id: 'system', label: 'ระบบและข้อผิดพลาด' },
];

const TONE_CLASS = {
  positive: 'text-emerald-700 dark:text-emerald-400',
  negative: 'text-rose-700 dark:text-rose-400',
  muted: 'text-text-muted',
  neutral: 'text-text',
};

function todayInBangkok() {
  // The backend windows on Asia/Bangkok, so the default the page sends must agree — a browser in another
  // timezone would otherwise ask for the wrong day and get a confusingly empty table.
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date());
}

// `!value` alone is not enough: a non-empty value that doesn't parse to a real date leaves `new Date` an
// Invalid Date. Intl.DateTimeFormat#format then throws RangeError synchronously, during render, inside a
// DataTable column — not inside a promise, so react-query's isError never sees it.
function isValidDate(date) {
  return !Number.isNaN(date.getTime());
}

function formatDateTime(value) {
  if (!value) return '-';
  const date = new Date(value);
  if (!isValidDate(date)) return '-';
  return new Intl.DateTimeFormat('th-TH', {
    timeZone: 'Asia/Bangkok', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
  }).format(date);
}

function personLabel(row) {
  const name = row.name || row.actorName;
  const code = row.employeeCode || row.actorEmployeeCode;
  if (name && code) return `${name} (${code})`;
  return name || code || row.email || row.actorEmail || 'ไม่ทราบผู้ใช้';
}

const KIND_LABEL = { JOB: 'งานเบื้องหลัง', LOG: 'ข้อความระบบ', UI: 'หน้าจอ' };

// A browser error (kind UI) has a real page address; its logger is only the route pattern.
const sourceOf = (row) => row.pagePath || row.logger;
const uiPerson = (row) => personLabel({ name: row.employeeName, employeeCode: row.employeeCode });

function FeedbackLink({ id }) {
  return <Link to={`/whats-new?tab=feedback&request=${id}`} className="font-bold text-link">คำขอ #{id}</Link>;
}

export function ActivityLogPage() {
  const isMobile = useIsMobile();
  const [tab, setTab] = useState('actions');
  const [from, setFrom] = useState(todayInBangkok);
  const [to, setTo] = useState(todayInBangkok);

  const range = useMemo(() => ({ from, to }), [from, to]);

  const auditQuery = useQuery({
    queryKey: ['activityLog', 'audit', range],
    queryFn: () => api.activityLog.audit(range),
    enabled: tab === 'actions',
  });

  const systemQuery = useQuery({
    queryKey: ['activityLog', 'system', range],
    queryFn: () => api.activityLog.events(range),
    enabled: tab === 'system',
  });

  const auditColumns = useMemo(() => [
    { key: 'at', header: 'เวลา', render: (row) => formatDateTime(row.at) },
    { key: 'actor', header: 'ผู้ดำเนินการ', render: (row) => personLabel(row) },
    {
      key: 'action',
      header: 'การดำเนินการ',
      render: (row) => (
        <span className={TONE_CLASS[actionTone(row.action)] || TONE_CLASS.neutral}>
          {actionLabel(row.action)}
        </span>
      ),
    },
    {
      key: 'subject',
      header: 'เกี่ยวกับ',
      render: (row) => row.subjectName || (row.entityId ? `${row.entity} #${row.entityId}` : '-'),
    },
  ], []);

  const systemColumns = useMemo(() => [
    { key: 'at', header: 'เวลา', render: (row) => formatDateTime(row.at) },
    {
      key: 'kind',
      header: 'ประเภท',
      render: (row) => KIND_LABEL[row.kind] ?? row.kind,
    },
    {
      key: 'level',
      header: 'ระดับ',
      render: (row) => (
        <span className={row.level === 'ERROR' ? TONE_CLASS.negative : row.level === 'WARN' ? 'text-amber-700 dark:text-amber-400' : TONE_CLASS.muted}>
          {row.level}
        </span>
      ),
    },
    { key: 'logger', header: 'ที่มา', render: (row) => <code className="text-xs">{sourceOf(row) || '-'}</code> },
    {
      key: 'message',
      header: 'รายละเอียด',
      render: (row) => (
        <div className="flex flex-col gap-0.5">
          <span className={row.kind === 'UI' ? 'whitespace-normal wrap-anywhere' : undefined}>{row.message}</span>
          {row.exceptionType && (
            <span className="text-xs text-text-muted">
              {row.exceptionType}{row.exceptionMessage ? `: ${row.exceptionMessage}` : ''}
            </span>
          )}
          {/* One frame by design — see V159. Never a full trace on a web page. */}
          {row.firstFrame && <code className="text-[11px] text-text-faint">{row.firstFrame}</code>}
          {row.kind === 'UI' && (
            <>
              <span className="text-xs text-text-muted">{deviceLabel(row)}</span>
              <span className="flex flex-wrap gap-x-2 text-xs text-text-muted">
                {uiPerson(row)}{row.feedbackId ? <FeedbackLink id={row.feedbackId} /> : null}
              </span>
            </>
          )}
        </div>
      ),
    },
    {
      key: 'durationMs',
      header: 'ใช้เวลา',
      align: 'right',
      render: (row) => (row.durationMs == null ? '-' : `${row.durationMs.toLocaleString('th-TH')} ms`),
    },
  ], []);

  const QUERIES = { actions: auditQuery, system: systemQuery };
  const COLUMNS = { actions: auditColumns, system: systemColumns };
  // Whole literal strings so Tailwind's scanner sees them; one template per tab's column count.
  const GRID = {
    actions: 'grid-cols-[minmax(0,1.1fr)_minmax(0,1.3fr)_minmax(0,1.3fr)_minmax(0,2fr)] nav-drawer:min-w-[720px] reflow-cards',
    system: 'grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_4.5rem_minmax(0,1.4fr)_minmax(0,3fr)_5.5rem] nav-drawer:min-w-[900px] reflow-cards',
  };
  const EMPTY = {
    actions: 'ไม่มีการดำเนินการในช่วงเวลานี้',
    system: 'ไม่มีข้อผิดพลาดหรืองานเบื้องหลังในช่วงเวลานี้',
  };

  const active = QUERIES[tab];
  const rows = active.data ?? [];
  const columns = COLUMNS[tab];
  const emptyMessage = EMPTY[tab];

  if (isMobile) {
    const actionPill = (action) => {
      const tone = actionTone(action);
      if (tone === 'positive') return { tone: 'ok', label: 'อนุมัติ' };
      if (tone === 'negative') return { tone: 'bad', label: 'ไม่อนุมัติ' };
      if (tone === 'muted') return { tone: 'neutral', label: 'ยกเลิก' };
      return /^(SUBMIT|CREATE_)/.test(action || '') ? { tone: 'info', label: 'ยื่นคำขอ' } : { tone: 'neutral', label: 'บันทึก' };
    };
    const toItem = {
      actions: (row) => ({
        key: row.id,
        title: actionLabel(row.action),
        lines: [`ผู้ดำเนินการ ${personLabel(row)} · เกี่ยวกับ ${row.subjectName || (row.entityId ? `${row.entity} #${row.entityId}` : '-')}`, formatDateTime(row.at)],
        pill: actionPill(row.action),
      }),
      system: (row) => ({
        key: row.id,
        title: row.message,
        lines: [
          `${formatDateTime(row.at)} · ${KIND_LABEL[row.kind] ?? row.kind}${sourceOf(row) ? ` · ${sourceOf(row)}` : ''}${row.durationMs == null ? '' : ` · ${row.durationMs.toLocaleString('th-TH')} ms`}`,
          row.exceptionType ? `${row.exceptionType}${row.exceptionMessage ? `: ${row.exceptionMessage}` : ''}` : null,
          row.firstFrame,
          ...(row.kind === 'UI' ? [deviceLabel(row), uiPerson(row), row.feedbackId ? <FeedbackLink id={row.feedbackId} /> : null] : []),
        ],
        pill: { tone: row.level === 'ERROR' ? 'bad' : row.level === 'WARN' ? 'warn' : 'neutral', label: row.level },
      }),
    }[tab];
    return (
      <ActivityLogPhone
        tabs={TABS}
        tab={tab}
        onTab={setTab}
        from={from}
        to={to}
        onFrom={setFrom}
        onTo={setTo}
        items={rows.map(toItem)}
        heading={TABS.find((entry) => entry.id === tab).label}
        loading={active.isLoading}
        error={active.isError}
        onRetry={active.refetch}
        emptyMessage={emptyMessage}
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="บันทึกการใช้งานระบบ"
        subtitle="ดูว่าใครยื่นหรืออนุมัติอะไรบ้าง และระบบมีข้อผิดพลาดอะไร"
      />

      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-text-muted">ตั้งแต่วันที่</span>
          <ThaiDateInput
            value={from}
            max={to}
            onChange={(event) => setFrom(event.target.value)}
            className="rounded-md border border-border bg-surface px-3 py-2"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-text-muted">ถึงวันที่</span>
          <ThaiDateInput
            value={to}
            min={from}
            onChange={(event) => setTo(event.target.value)}
            className="rounded-md border border-border bg-surface px-3 py-2"
          />
        </label>
      </div>

      <Tabs items={TABS} value={tab} onChange={setTab} ariaLabel="มุมมองบันทึกการใช้งาน" idPrefix="activity-log" />

      <DataTable
        columns={columns}
        rows={rows}
        getRowKey={(row) => row.id}
        gridClassName={GRID[tab]}
        loading={active.isLoading}
        error={active.isError}
        onRetry={active.refetch}
        pageSize={25}
        stickyHeader
        emptyState={<EmptyState title={emptyMessage} />}
      />
    </div>
  );
}

export default ActivityLogPage;
