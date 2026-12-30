import { Link } from 'react-router-dom';
import { Skeleton } from '../../components/common/Skeleton.jsx';
import { PHONE_PAD, PhoneCard, PhoneKv, PhonePill, PhoneRow, PhoneSection } from '../../components/common/phone.jsx';
import { PhoneBell, PhoneHeader } from '../../components/layout/PhoneShell.jsx';
import { formatMoney } from '../../utils/format.js';
import { WORKLIST_MAX_ROWS } from './dashboardParts.jsx';

// Shared phone blocks of the CEO and sales-manager homes (boards H40, H41). Presentation only: every row opens the
// page that owns the action, exactly as the desktop worklist does.

/** Landing header: the bar title, the view tabs under it, the greeting line. */
export function PhoneLanding({ title, switcher, subtitle, children }) {
  return (
    <div className="grid min-w-0 gap-4">
      <PhoneHeader title={title} action={<PhoneBell />} />
      {switcher}
      {subtitle ? <p className="m-0 px-1 text-md text-text-muted">{subtitle}</p> : null}
      {children}
    </div>
  );
}

const Sub = ({ children }) => <small className="block text-sm text-text-muted">{children}</small>;
export const Code = ({ children }) => <span className="font-mono">{children}</span>;

/** One flat card: a header row per group (title + count pill), then its rows with an action pill and a chevron. */
export function PhoneWorklist({ groups, onOpen }) {
  return (
    <PhoneCard>
      {groups.map((g) => (
        <div key={g.key} data-testid={`worklist-group-${g.key}`} aria-busy={g.rows === null && !g.failed ? 'true' : undefined}>
          <PhoneRow
            className="min-h-12 bg-surface-subtle"
            title={g.label}
            lines={g.sub ? [g.sub] : []}
            trailing={g.failed ? <Link to={g.to} className="text-phone-md font-bold text-link no-underline">ดูทั้งหมด</Link> : <PhonePill tone={g.tone ?? 'warn'}>{g.count} รายการ</PhonePill>}
          />
          {g.failed ? <p className="m-0 px-4 py-2 text-sm text-danger">โหลดไม่สำเร็จ</p> : g.rows === null ? (
            <div className="px-4 py-3" role="status" aria-label={`กำลังโหลด${g.label}`}><Skeleton height={36} /></div>
          ) : g.rows.slice(0, WORKLIST_MAX_ROWS).map((row) => (
            <PhoneRow
              key={row.testId}
              data-testid={row.testId}
              onClick={() => onOpen(row.to)}
              title={row.entity}
              lines={[row.meta, row.amount, row.wait ? <span key="wait" className={row.wait.late ? 'font-bold text-warning-dark' : undefined}>{row.wait.text}</span> : null]}
              trailing={row.cta ? <PhonePill tone={g.pill ?? 'info'}>{row.cta}</PhonePill> : null}
              chevron
            />
          ))}
          {!g.failed && g.rows && g.rows.length > WORKLIST_MAX_ROWS ? (
            <PhoneRow to={g.to} className="min-h-12" title={<span className="text-phone-md text-link">อีก {g.rows.length - WORKLIST_MAX_ROWS} รายการ</span>} />
          ) : null}
        </div>
      ))}
    </PhoneCard>
  );
}

/** Figures as label / value rows with a muted caption (board `.kv`). */
export function PhoneFigures({ figures, header, children }) {
  return (
    <PhoneCard className={PHONE_PAD}>
      {header}
      {figures.map((f, i) => (
        <div key={f.label} className={i === 0 && !header ? 'grid gap-0.5' : 'grid gap-0.5 border-0 border-t border-solid border-border-subtle pt-2.5'}>
          {f.lead ? (
            <>
              <Sub>{f.label}</Sub>
              <b className="text-3xl leading-[1.2] tabular-nums">{f.value}</b>
            </>
          ) : (
            <PhoneKv label={f.tag ? <span className="inline-flex items-center gap-2">{f.label}{f.tag}</span> : f.label}><span className={f.danger ? 'text-danger-dark' : undefined}>{f.value}</span></PhoneKv>
          )}
          {f.caption ? <Sub>{f.caption}</Sub> : null}
        </div>
      ))}
      {children}
    </PhoneCard>
  );
}

/** ความเคลื่อนไหวของทีม: one card row per owner. `rows` from summariseByOwner. */
export function PhoneTeamMovement({ rows, range, catalogReady, ordersFailed, rangeLabel }) {
  return (
    <PhoneSection title="ความเคลื่อนไหวของทีม" meta={rangeLabel}>
      {rows === null ? <PhoneCard className={PHONE_PAD}><Sub>กำลังโหลด…</Sub></PhoneCard> : rows.length === 0 ? (
        <PhoneCard className={PHONE_PAD}><Sub>ยังไม่มีงานที่เปิดอยู่</Sub></PhoneCard>
      ) : (
        <PhoneCard>
          {rows.map((r) => (
            <PhoneRow
              key={r.ownerId}
              data-testid={`team-row-${r.ownerId}`}
              to={`/tickets?owner=${r.ownerId}&from=${range.from}&to=${range.to}`}
              align="start"
              title={r.ownerName}
              lines={[
                `งานที่เปิดอยู่ ${r.open} · ขยับขั้น ${r.moved} · มีกิจกรรม ${r.activity}`,
                `เลยนัด ${r.overdue} · ไม่เคลื่อนไหว ${r.silent}`,
                `ยอดที่สั่งซื้อแล้ว ${catalogReady ? formatMoney(r.won) : '—'} · ยอดคาดหวัง ${catalogReady ? formatMoney(r.expected) : '—'}`,
              ]}
              trailing={r.silent > 0 ? <PhonePill tone="warn">เงียบ {r.silent}</PhonePill> : null}
            />
          ))}
          {ordersFailed ? <p role="alert" className="m-0 px-4 py-3 text-xs text-danger">โหลดยอดที่สั่งซื้อแล้ว/ยอดคาดหวังไม่สำเร็จ ลองรีเฟรชหน้านี้</p> : null}
        </PhoneCard>
      )}
    </PhoneSection>
  );
}
