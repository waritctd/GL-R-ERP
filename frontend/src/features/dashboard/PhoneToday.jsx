import { Link } from 'react-router-dom';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { PhoneActionBar, PhoneHeader, PhoneLargeTitle } from '../../components/layout/PhoneShell.jsx';
import { formatMoney } from '../../utils/format.js';
import { timeLabel } from '../salesBoard/visitWeek.js';

// M20 (phone): วันนี้ของฉัน. The same rows, visits and report SalesToday already builds, laid out as the board draws
// them; every button opens the dialog it opened before (ctx / act come from the page).
function Section({ title, hint, children }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="m-0 flex items-baseline justify-between px-1 text-sm font-bold text-text-secondary">
        {title}{hint ? <span className="font-normal text-text-muted">{hint}</span> : null}
      </h2>
      {children}
    </section>
  );
}

const CARD = 'm-0 list-none overflow-hidden rounded-md border border-border bg-surface p-0';

/** `queue`: the invoice issuer's รอคุณออกใบกำกับ list (IV1), above everything else. */
export function PhoneToday({ queue = null, greeting, nextVisit, tomorrowCount, followRows, dueRows, ledger, nextRound, monthLabel, ctx, busy, onAct, onQuote }) {
  const share = ledger?.total > 0 ? Math.min(100, Math.round((ledger.received / ledger.total) * 100)) : 0;
  return (
    <>
      <PhoneHeader hidden />
      <PhoneLargeTitle title={queue ? 'งานวันนี้' : 'วันนี้ของฉัน'} subtitle={greeting} />
      {queue}
      <Section title="นัดถัดไป" hint={nextVisit ? (timeLabel(nextVisit.plannedTime) ? `วันนี้ ${timeLabel(nextVisit.plannedTime)}` : 'วันนี้') : null}>
        <div className="flex flex-col gap-2.5 rounded-md border border-border bg-surface px-4 py-3.5">
          {nextVisit ? (
            <div className="flex items-start justify-between gap-3">
              <span className="flex min-w-0 flex-col gap-0.5">
                <b className="text-lg">{[nextVisit.contactName, nextVisit.ticketTitle].filter(Boolean).join(' · ')}</b>
                {nextVisit.note ? <span className="text-sm text-text-muted">{nextVisit.note}</span> : null}
              </span>
              <StatusBadge tone="info">วันนี้</StatusBadge>
            </div>
          ) : <p className="m-0 text-md text-text-muted">วันนี้ไม่มีนัดหมาย{tomorrowCount > 0 ? ` · พรุ่งนี้ ${tomorrowCount} นัด` : ''}</p>}
          <Link to="/visits" className="flex min-h-12 items-center justify-center rounded-md border-[1.5px] border-border-input bg-surface text-lg font-bold text-icon-muted no-underline">ดูนัดทั้งสัปดาห์</Link>
        </div>
      </Section>
      <Section title="ทำต่อ">
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="ทำต่อ">
          <Button type="button" variant="secondary" className="min-h-12" onClick={ctx.openCallPicker}><Icon name="phone" size={18} />โทรแล้ว</Button>
          <Button type="button" variant="secondary" className="min-h-12" onClick={ctx.openSample}><Icon name="package" size={18} />ส่งตัวอย่าง</Button>
          <Button type="button" variant="secondary" className="col-span-2 min-h-12" onClick={onQuote}><Icon name="fileText" size={18} />ทำใบเสนอราคา</Button>
        </div>
      </Section>
      {followRows.length > 0 ? (
        <Section title={`ควรตามต่อ (${followRows.length})`}>
          <ul className={CARD}>
            {followRows.map((row) => (
              <li key={row.key} data-testid={`today-row-${row.key}`} className="flex flex-wrap items-center gap-3 border-t border-border-subtle px-4 py-2.5 first:border-t-0">
                <Link to={row.to ?? '#'} className="flex min-h-11 min-w-0 flex-1 basis-40 flex-col justify-center gap-0.5 text-text no-underline">
                  <b className="text-lg">{row.name}</b>
                  <small className="text-sm text-text-muted"><code className="font-mono">{row.code}</code>{row.reason ? ` · ${row.reason}` : ''}</small>
                </Link>
                {row.amount ? <b className="text-phone-md tabular-nums">{row.amount}</b> : null}
                <Button type="button" variant="secondary" className="min-h-11" disabled={busy} onClick={() => onAct(row.act)}>{row.button}</Button>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      {dueRows.length > 0 ? (
        <Section title={`ค้าง ${dueRows.length} นัด`} hint="ยังไม่ได้ติ๊ก">
          <ul className={CARD}>
            {dueRows.map((row) => (
              <li key={row.key} data-testid={`today-row-${row.key}`} className="flex items-center gap-3 border-t border-border-subtle px-4 py-2.5 first:border-t-0">
                <span className="flex min-w-0 flex-1 flex-col"><b className="text-lg">{row.name}{row.code ? ` · ${row.code}` : ''}</b><small className="text-sm text-text-muted">{row.reason}</small></span>
                <Button type="button" variant="secondary" className="min-h-11" disabled={busy} onClick={() => onAct(row.act)}>{row.button}</Button>
              </li>
            ))}
          </ul>
          <p className="m-0 px-1 text-md text-text-muted">ติ๊กว่าไปแล้ว หรือยกเลิกนัดที่ไม่ได้ไป</p>
        </Section>
      ) : null}
      {ledger ? (
        <Section title="เงินเข้าเดือนนี้" hint={monthLabel}>
          <div className="flex flex-col gap-2.5 rounded-md border border-border bg-surface px-4 py-3.5">
            <div className="flex items-baseline justify-between gap-3 text-md"><span className="text-text-muted">รับแล้ว</span><b className="text-xl tabular-nums">{formatMoney(ledger.received)}</b></div>
            <div role="img" aria-label={`รับแล้ว ${share} เปอร์เซ็นต์ของที่คาด`} className="h-1.5 overflow-hidden rounded-full bg-surface-subtle"><i className="block h-full bg-success" style={{ width: `${share}%` }} /></div>
            <p className="m-0 text-md text-text-muted">จากที่คาด {formatMoney(ledger.total)}{nextRound ? ` · รอบถัดไป ${nextRound}` : ''}</p>
          </div>
        </Section>
      ) : null}
      <Section title="หน้าอื่น">
        <ul className={CARD}>
          {[['ดูงานทั้งหมด', '/tickets'], ['นัดเข้าพบทั้งสัปดาห์', '/visits']].map(([label, to]) => (
            <li key={to} className="border-t border-border-subtle first:border-t-0">
              <Link to={to} className="flex min-h-14 items-center gap-3 px-4 text-lg font-bold text-text no-underline">
                <span className="flex-1">{label}</span><Icon name="chevronRight" size={18} className="text-text-muted" aria-hidden="true" />
              </Link>
            </li>
          ))}
          <li className="border-t border-border-subtle">
            <button type="button" onClick={ctx.openCreate} className="flex min-h-14 w-full cursor-pointer items-center gap-3 border-0 bg-transparent px-4 text-left text-lg font-bold text-text">
              <span className="flex-1">งานใหม่</span><Icon name="chevronRight" size={18} className="text-text-muted" aria-hidden="true" />
            </button>
          </li>
        </ul>
      </Section>
      <PhoneActionBar>
        <Button type="button" data-testid="log-visit-sticky" className="min-h-12" onClick={ctx.openLog}><Icon name="plus" size={18} />บันทึกเข้าพบ</Button>
      </PhoneActionBar>
    </>
  );
}
