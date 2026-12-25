import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { notificationsQueryOptions } from '../../components/common/NotificationBell.jsx';
import { todoCount } from '../../components/common/notificationKind.js';
import { PhoneHeader } from '../../components/layout/PhoneShell.jsx';
import { PHONE_PAD, PhoneCard, PhoneKv, PhonePill, PhoneRow, PhoneSection, PhoneStack } from '../../components/common/phone.jsx';
import { WORKLIST_MAX_ROWS } from './dashboardParts.jsx';

// The account home on a phone (board H53): money band, one flat worklist of tappable rows under a header row per
// next action, and the deals held for goods. Desktop and tablet keep AccountOverview's own layout.
const PILLS = {
  chaseOverdue: { tone: 'bad', label: 'เกินกำหนด' },
  confirmDeposit: { tone: 'warn', label: 'รอยืนยัน' },
  confirmFinalPayment: { tone: 'info', label: 'ส่วนที่เหลือ' },
  confirmCloseReady: { tone: 'ok', label: 'ชำระครบ' },
  recordInvoiceCommission: { tone: 'info', label: 'ค่าคอม' },
};

const Sub = ({ children }) => <small className="block text-sm text-text-muted">{children}</small>;
const Amount = ({ children }) => <span className="whitespace-nowrap text-phone-md font-bold tabular-nums">{children}</span>;

/** "PR-2026-0013 · เกินกำหนด" -> the deal code in mono, then the rest (board `.code`). */
function Meta({ text }) {
  const [code, ...rest] = text.split(' · ');
  return <><span className="font-mono">{code}</span>{rest.length ? ` · ${rest.join(' · ')}` : ''}</>;
}

function BandRow({ label, caption, children }) {
  return (
    <div className="border-0 border-t border-solid border-border-subtle pt-2.5">
      <PhoneKv label={<>{label}{caption ? <Sub>{caption}</Sub> : null}</>}>{children}</PhoneKv>
    </div>
  );
}

function Bell() {
  const navigate = useNavigate();
  const unread = todoCount(useQuery(notificationsQueryOptions).data ?? []); // spec 0036: ต้องทำ only
  return (
    <span className="relative flex-none">
      <Button type="button" variant="icon" aria-label={unread > 0 ? `แจ้งเตือน ${unread} รายการใหม่` : 'แจ้งเตือน'} className="border-0 bg-transparent text-primary" onClick={() => navigate('/notifications')}>
        <Icon name="bell" size={22} />
      </Button>
      {unread > 0 ? (
        <span aria-hidden="true" className="pointer-events-none absolute top-1.5 right-1 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-danger px-1 text-xs font-bold text-surface">{unread > 9 ? '9+' : unread}</span>
      ) : null}
    </span>
  );
}

export function AccountPhoneHome({ queue = null, subtitle, band, groups, settled, total, allEmpty, held, heldTotal, heldFailed }) {
  return (
    <PhoneStack>
      <PhoneHeader title="ภาพรวมการเงิน" action={<Bell />} />
      <p className="m-0 px-1 text-md text-text-muted">{subtitle}</p>
      {queue}

      <PhoneSection title="การเงินเดือนนี้">
        <PhoneCard className={PHONE_PAD}>
          <div className="flex flex-col gap-0.5">
            <Sub>ค้างรับทั้งหมด</Sub>
            <b className="text-3xl leading-[1.2] tabular-nums">{band.outstanding}</b>
            <Sub>ยอดคงค้างรวม (หน้าการเงิน)</Sub>
          </div>
          <BandRow label={<>เกินกำหนดชำระ {band.overdueCount > 0 ? <PhonePill tone="bad">ต้องตาม</PhonePill> : null}</>} caption={band.overdueCaption}>
            <span className="text-danger-dark">{band.overdue}</span>
          </BandRow>
          <BandRow label="รอรับมัดจำ" caption={band.depositCaption}>{band.deposit}</BandRow>
          <BandRow label="รับแล้ว (เดือนนี้)" caption={band.receivedCaption}>{band.received}</BandRow>
        </PhoneCard>
      </PhoneSection>

      <PhoneSection title="สิ่งที่ต้องทำ" meta={settled ? `รวม ${total} รายการ` : null}>
        {settled && allEmpty ? (
          <PhoneCard className={PHONE_PAD}><span className="text-md font-bold text-text-muted">ไม่มีรายการที่ต้องดำเนินการตอนนี้</span></PhoneCard>
        ) : (
          <PhoneCard>
            {groups.filter((g) => g.isFailed || g.count > 0).map((g) => (
              <div key={g.key} data-testid={`worklist-group-${g.key}`}>
                <PhoneRow
                  className="min-h-12 bg-surface-subtle"
                  title={g.label}
                  lines={[g.isFailed ? 'โหลดไม่สำเร็จ' : g.summary]}
                  trailing={g.isFailed
                    ? <Link to={g.to} className="text-phone-md font-bold text-link no-underline">ดูทั้งหมด</Link>
                    : <PhonePill tone={PILLS[g.key].tone}>{PILLS[g.key].label}</PhonePill>}
                />
                {g.rows?.slice(0, WORKLIST_MAX_ROWS).map((row) => (
                  <PhoneRow key={row.testId} data-testid={row.testId} to={row.to} title={row.entity} lines={[<Meta key="m" text={row.meta} />]} trailing={<Amount>{row.amount}</Amount>} />
                ))}
                {(g.rows?.length ?? 0) > WORKLIST_MAX_ROWS ? (
                  <PhoneRow to={g.to} className="min-h-12" title={<span className="text-phone-md text-link">อีก {g.rows.length - WORKLIST_MAX_ROWS} รายการ</span>} />
                ) : null}
              </div>
            ))}
          </PhoneCard>
        )}
      </PhoneSection>

      {heldFailed || held.length > 0 ? (
        <PhoneSection title="รอสินค้าเข้า" meta={heldFailed ? 'โหลดไม่สำเร็จ' : `${held.length} งาน · ${heldTotal}`}>
          <div data-testid="awaiting-goods-panel" className="grid gap-2">
            {heldFailed ? null : (
              <PhoneCard>
                {held.map((row) => (
                  <PhoneRow key={row.id} data-testid={`awaiting-goods-row-${row.id}`} title={row.entity} lines={[<Meta key="m" text={row.meta} />]} trailing={<Amount>{row.amount}</Amount>} />
                ))}
              </PhoneCard>
            )}
            <p className="m-0 px-1 text-md text-text-muted">รับชำระส่วนที่เหลือได้เมื่องานถึงขั้น 4 ส่งมอบ</p>
          </div>
        </PhoneSection>
      ) : null}
    </PhoneStack>
  );
}
