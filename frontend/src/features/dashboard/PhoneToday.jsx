import { Link } from 'react-router-dom';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { PHONE_PAD, PhoneCard, PhoneKv, PhonePill, PhoneRow, PhoneSection, PhoneStack } from '../../components/common/phone.jsx';
import { Skeleton } from '../../components/common/Skeleton.jsx';
import { PhoneActionBar } from '../../components/layout/PhoneShell.jsx';
import { formatMoney } from '../../utils/format.js';
import { bangkokNowHm, timeLabel } from '../salesBoard/visitWeek.js';
import { PhoneLanding } from './ExecPhone.jsx';
import { TODAY_GROUPS } from './repToday.js';

// Board TD2: the rep's งานวันนี้ on a phone. The same rows, visits and report numbers as the desktop page (TD1);
// every button runs what it runs there.

const Muted = ({ children }) => <p className="m-0 px-4 py-3.5 text-phone-md text-text-muted">{children}</p>;
const Failed = () => <p role="alert" className="m-0 px-4 py-3.5 text-phone-md font-bold text-danger">โหลดไม่สำเร็จ</p>;
const OUTLINE = 'min-h-11 !text-primary';
const ROW_BTN = `${OUTLINE} max-w-[45%] flex-none`;
const DIVIDED = 'border-0 border-t border-solid border-border-subtle first:border-t-0';

function ReportCard({ rep, undated, undatedCount, commission, onCommission }) {
  const total = rep.ordersOpen + rep.visitsDue;
  const done = rep.ordersWithDate + rep.visitsDueWithResult;
  const counts = [['เลื่อนขั้น', rep.stageMoves, 'งาน'], ['ใบเสนอราคา', rep.quotationsIssued, 'ใบ'], ['เข้าพบ', rep.visitsDone, 'นัด'], ['ยืนยันคำสั่งซื้อ', rep.ordersConfirmed, 'งาน']];
  return (
    <PhoneCard className={PHONE_PAD}>
      <div className="grid gap-0.5">
        <span className="text-sm text-text-muted">ข้อมูลที่ใช้จัดทำรายงาน</span>
        <b className="text-3xl leading-[1.2] tabular-nums">
          {done} <span className="text-lg font-semibold text-text-muted">จาก {total} รายการ ครบถ้วน</span>
        </b>
      </div>
      {total > 0 ? (
        <div className="flex gap-1" role="img" aria-label={`ข้อมูลรายงานครบถ้วน ${done} จาก ${total} รายการ`}>
          {Array.from({ length: total }, (_, i) => <i key={i} className={`h-3.5 min-w-0 flex-1 rounded-[3px] ${i < done ? 'bg-success' : 'bg-warning-bg'}`} />)}
        </div>
      ) : null}
      <div className="grid gap-2.5">
        <PhoneKv label="กำหนดรับเงินของงานที่สั่งซื้อ">{rep.ordersWithDate} จาก {rep.ordersOpen} งาน</PhoneKv>
        <div className="border-0 border-t border-solid border-border-subtle pt-2.5">
          <PhoneKv label="ผลการเข้าพบที่ถึงกำหนด">{rep.visitsDueWithResult} จาก {rep.visitsDue} นัด</PhoneKv>
        </div>
      </div>
      <div className="grid gap-2 rounded-md bg-surface-subtle px-3 py-2.5">
        <h3 className="m-0 text-sm font-bold">สัปดาห์นี้คุณบันทึกแล้ว</h3>
        <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-1.5">
          {counts.map(([label, n, unit]) => (
            <div key={label} className="flex justify-between gap-2 text-sm">
              <dt className="text-text-muted">{label}</dt>
              <dd className="m-0 font-bold tabular-nums">{n} {unit}</dd>
            </div>
          ))}
        </dl>
        <p className="m-0 text-xs text-text-muted">ระบบสรุปรายงานสัปดาห์นี้ให้แก่ผู้จัดการฝ่ายขายจากข้อมูลที่คุณบันทึก อัปเดตทันทีทุกครั้งที่บันทึก</p>
      </div>
      <div className="flex justify-between gap-3 text-phone-md">
        <span className="text-text-muted">ยังไม่นับในประมาณการ<small className="block text-xs">{undatedCount} งานยังไม่ระบุวันรับเงิน</small></span>
        <b className="tabular-nums">{formatMoney(undated)}</b>
      </div>
      {onCommission ? <button type="button" onClick={onCommission} className="flex min-h-11 w-full cursor-pointer justify-between gap-3 border-0 border-t border-solid border-border-subtle bg-transparent px-0 pt-2.5 pb-0 text-left font-[inherit] text-phone-md text-text">
        <span className="text-text-muted">ค่าคอมประมาณการ (เดือนนี้)<small className="block text-xs">คิดจากยอดที่บันทึกรับชำระแล้ว</small></span>
        <b className="tabular-nums">{commission}</b>
      </button> : null}
    </PhoneCard>
  );
}

function Visits({ visits, tomorrowCount, onDone, onMove }) {
  const next = visits.find((v) => v.status === 'PLANNED');
  return (
    <PhoneSection title="นัดหมายวันนี้" meta={`เข้าพบแล้ว ${visits.filter((v) => v.status === 'DONE').length} จาก ${visits.length}`}>
      <PhoneCard>
        {visits.length === 0 ? <Muted>วันนี้ไม่มีนัดหมาย</Muted> : visits.map((v) => {
          const muted = v.status === 'DONE';
          return (
            <div key={v.id} data-testid={`today-visit-${v.id}`} className={`flex gap-3 px-4 py-2.5 ${DIVIDED}`}>
              <b className={`w-12 flex-none text-phone-md tabular-nums ${muted ? 'text-text-muted' : ''}`}>{timeLabel(v.plannedTime) || '–'}</b>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <b className={`text-lg ${muted ? 'text-text-muted' : ''}`}>{v.contactName}</b>
                <small className="text-sm text-text-muted">{[v.ticketTitle, muted ? 'เข้าพบแล้ว' : v.note].filter(Boolean).join(' · ')}</small>
                {v === next ? (
                  <span className="mt-1.5 grid grid-cols-2 gap-2">
                    <Button type="button" variant="secondary" className={OUTLINE} onClick={() => onDone(v)}>เข้าพบแล้ว</Button>
                    <Button type="button" variant="secondary" className={OUTLINE} onClick={() => onMove(v)}>เลื่อนนัด</Button>
                  </span>
                ) : null}
              </div>
            </div>
          );
        })}
        <PhoneRow to="/visits" className="border-t" title="ดูนัดทั้งสัปดาห์" lines={[tomorrowCount > 0 ? `พรุ่งนี้ ${tomorrowCount} นัด` : null]} />
      </PhoneCard>
    </PhoneSection>
  );
}

function Worklist({ rows, busy, onAct }) {
  // The board names a row by its job only; two orders of one job still need their codes to be told apart.
  const shared = (name) => rows.filter((r) => r.name === name).length > 1;
  return TODAY_GROUPS.map((g) => {
    const list = rows.filter((r) => r.group === g.key);
    if (!list.length) return null;
    return (
      <section key={g.key} data-testid={`today-group-${g.key}`} aria-label={g.label} className={DIVIDED}>
        <h3 className="m-0 flex items-baseline justify-between gap-3 bg-surface-subtle px-4 py-2 text-sm font-bold">
          {g.label}<span className="font-normal tabular-nums text-text-muted">{list.length} รายการ</span>
        </h3>
        <ul className="m-0 list-none p-0">
          {list.map((row) => {
            const text = (
              <>
                <b className="text-lg">{row.name}</b>
                {row.code && shared(row.name) ? <small className="font-mono text-sm text-text-muted">{row.code}</small> : null}
                <small className="text-sm text-text-muted">{row.reason}</small>
                {row.amount && row.amount !== '—' ? <small className="text-sm tabular-nums text-text-muted">{row.amount}</small> : null}
              </>
            );
            const block = 'flex min-h-11 min-w-0 flex-1 flex-col gap-0.5 text-text no-underline';
            return (
              <li key={row.key} data-testid={`today-row-${row.key}`} className="flex items-start gap-3 border-0 border-t border-solid border-border-subtle px-4 py-2.5">
                {row.to ? <Link to={row.to} className={block}>{text}</Link> : <span className={block}>{text}</span>}
                <Button type="button" variant="secondary" className={ROW_BTN} disabled={busy} onClick={() => onAct(row.act)}>{row.button}</Button>
              </li>
            );
          })}
        </ul>
      </section>
    );
  });
}

/** `queue`: the invoice issuer's รอคุณออกใบกำกับ list (IV1), above everything else. */
export function PhoneToday({
  switcher, panelProps, queue = null, summaryLine, rep, reportFailed, undated, undatedCount, commission, onCommission,
  visits, tomorrowCount, rows, rowsFailed, rowsLoading, entries, waiting, ctx, onAct,
}) {
  return (
    <PhoneLanding title="หน้าหลัก" switcher={switcher}>
      <div {...panelProps}>
        <PhoneStack>
          <p className="m-0 px-1 text-phone-md text-text-muted">{summaryLine}</p>
          {queue}
          <PhoneSection title="รายงานสัปดาห์ของคุณ">
            {reportFailed ? <PhoneCard><Failed /></PhoneCard> : !rep ? <Skeleton height={220} /> : (
              <ReportCard rep={rep} undated={undated} undatedCount={undatedCount} commission={commission} onCommission={onCommission} />
            )}
          </PhoneSection>
          <Visits visits={visits} tomorrowCount={tomorrowCount} onDone={ctx.tickVisit} onMove={ctx.reschedule} />
          <PhoneSection title="รายการที่ต้องอัปเดต" meta={!rowsFailed && !rowsLoading ? `${rows.length} รายการ` : null}>
            {rowsFailed ? <PhoneCard><Failed /></PhoneCard> : rowsLoading ? (
              <div role="status" aria-busy="true" aria-label="กำลังโหลดรายการที่ต้องอัปเดต"><Skeleton height={160} /></div>
            ) : (
              <PhoneCard>{rows.length ? <Worklist rows={rows} busy={ctx.resuming} onAct={onAct} /> : <Muted>ไม่มีรายการที่ต้องอัปเดตตอนนี้</Muted>}</PhoneCard>
            )}
          </PhoneSection>
          <PhoneSection title="บันทึกแล้ววันนี้" meta={entries ? `นับในรายงานแล้ว ${entries.length} รายการ` : null}>
            <PhoneCard>
              {reportFailed ? <Failed /> : !entries ? null : entries.length === 0 ? <Muted>วันนี้ยังไม่มีรายการที่บันทึก</Muted> : entries.map((e) => (
                <div key={`${e.at}-${e.kind}-${e.ticketId}`} className={`flex gap-3 px-4 py-2.5 ${DIVIDED}`}>
                  <span className="w-12 flex-none text-phone-md tabular-nums text-text-muted">{bangkokNowHm(new Date(e.at))}</span>
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <b className="text-lg font-semibold">{e.label}</b>
                    {e.ticketTitle ? <small className="text-sm text-text-muted">{e.ticketTitle}</small> : null}
                  </span>
                </div>
              ))}
            </PhoneCard>
          </PhoneSection>
          <PhoneSection title="รอฝ่ายอื่นดำเนินการ" meta={`${waiting.length} รายการ`}>
            <PhoneCard>
              {waiting.length === 0 ? <Muted>ไม่มีรายการที่รอฝ่ายอื่น</Muted> : waiting.map((r) => (
                <Link key={r.key} to={r.to} className={`flex min-h-14 items-start gap-3 px-4 py-2.5 text-text no-underline ${DIVIDED}`}>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <b className="text-lg">{r.who}</b>
                    <small className="text-sm text-text-muted">{r.name}</small>
                  </span>
                  {r.days != null ? <PhonePill>{r.days > 0 ? `รอ ${r.days} วัน` : 'รอตั้งแต่วันนี้'}</PhonePill> : null}
                </Link>
              ))}
            </PhoneCard>
          </PhoneSection>
        </PhoneStack>
      </div>
      <PhoneActionBar>
        <div className="grid grid-cols-2 gap-2">
          <Button type="button" variant="secondary" className="min-h-12 !text-primary" onClick={ctx.openCallPicker}>บันทึกการโทร</Button>
          <Button type="button" variant="secondary" className="min-h-12 !text-primary" onClick={ctx.openCreate}>งานใหม่</Button>
        </div>
        <Button type="button" data-testid="log-visit-sticky" className="min-h-12" onClick={ctx.openLog}><Icon name="plus" size={18} />บันทึกเข้าพบ</Button>
      </PhoneActionBar>
    </PhoneLanding>
  );
}
