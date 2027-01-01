import { useErrorReport } from '../../app/errorReporter.js';
import { Icon } from './Icon.jsx';

/** Under the crash panel: whether the report reached the admin, its reference, and the way to say more about it. */
export function ErrorReportStrip({ report }) {
  const { status, id, pagePath } = useErrorReport(report);
  if (status !== 'sent' && status !== 'waiting') return null;
  const sent = status === 'sent';
  return (
    <div role="status" className="flex items-center gap-2.5 rounded-b-md border border-t-0 border-solid border-border bg-surface-muted px-4 py-3 text-left">
      <span aria-hidden="true" className={`grid size-7 flex-none place-items-center rounded-full ${sent ? 'bg-success-bg text-success-dark' : 'bg-warning-bg text-warning-dark'}`}>
        <Icon name={sent ? 'check' : 'clock'} size={16} />
      </span>
      <span className="grid min-w-0 flex-1">
        <b className="text-sm text-text">{sent ? 'ส่งรายงานให้ผู้ดูแลระบบแล้ว' : 'ยังส่งรายงานไม่ได้ จะส่งให้เมื่อเชื่อมต่อได้'}</b>
        {sent ? (
          <small className="text-sm text-text-muted">รหัสอ้างอิง <b translate="no" className="text-text">ER-{id}</b></small>
        ) : null}
      </span>
      {/* A plain link, so the browser loads the portal afresh: after a crash the running app may be broken or out of date. */}
      {sent ? (
        <a href={`/whats-new?tab=feedback&report=${id}&page=${encodeURIComponent(pagePath)}`}
          className="inline-flex min-h-11 flex-none items-center font-bold text-link">เล่าเพิ่ม</a>
      ) : null}
    </div>
  );
}
