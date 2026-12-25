import { Icon } from '../../components/common/Icon.jsx';
import { PHONE_PAD, PhoneCard, PhonePill, PhoneKv, PhoneRow, PhoneSection } from '../../components/common/phone.jsx';
import { cn } from '../../utils/cn.js';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { formatThaiDate, fulfilmentStatusLabel } from '../../utils/format.js';
import { money } from './FinanceMilestoneSections.jsx';
import { hasNoDeposit, paymentRowTitle } from './moneyMilestone.js';
import { paymentDueBasisText } from './paymentDueText.js';

// The finance deal page on a phone (board M73): a hero, the money summary, five compact steps, the receipts and the
// notes. The full document list stays reachable under "เอกสารและรายละเอียดงาน" (FinanceDealPage). Presentation only.
const BLEED = '-mt-[var(--deal-scroll-pad-y)] -mr-[var(--deal-scroll-pad-x)] -ml-[var(--deal-scroll-pad-left)]';
const VAT_WORDS = { INCLUDING_VAT: 'ราคารวมภาษีมูลค่าเพิ่ม', EXCLUDING_VAT: 'ราคาไม่รวมภาษีมูลค่าเพิ่ม' };
const Code = ({ children }) => <span className="font-mono">{children}</span>;

export function PhoneDealHero({ deal }) {
  const quotation = deal.documents?.acceptedQuotation;
  return (
    <header className={cn('grid gap-2 bg-surface px-4 pt-3 pb-3.5', BLEED)}>
      <h2 className="m-0 text-xl font-bold leading-[1.25]">{deal.customerName || deal.title}</h2>
      {quotation?.number ? <p className="m-0 text-md text-text-muted">ใบเสนอราคา <Code>{quotation.number}</Code></p> : null}
      {deal.money.overdue ? <span className="self-start"><PhonePill tone="bad">เกินกำหนดชำระ</PhonePill></span> : null}
    </header>
  );
}

export function PhoneMoneyBand({ deal }) {
  const m = deal.money;
  const basis = paymentDueBasisText(m.paymentDueBasis, m.paymentDueCreditDays);
  let due = null;
  if (m.paymentDueDate) due = `ครบกำหนด ${formatThaiDate(m.paymentDueDate)}${basis ? ` · ${basis}` : ''}`;
  else if (basis) due = 'ยังไม่ถึงกำหนด — รอส่งมอบ';
  const note = [VAT_WORDS[m.amountVatBasis], due, m.closeConfirmedAt ? `ยืนยันพร้อมปิดงานแล้ว ${formatThaiDate(m.closeConfirmedAt)}` : null].filter(Boolean).join(' · ');
  return (
    <PhoneSection title="สรุปยอดเงิน">
      <PhoneCard className={PHONE_PAD}>
        <div>
          <span className="text-md text-text-muted">คงค้าง</span>
          <p className={cn('m-0 text-4xl font-bold leading-[1.2] tabular-nums', m.overdue ? 'text-danger-dark' : 'text-text')}>{money(m.amountOutstanding)}</p>
        </div>
        <PhoneKv label="ยอดที่ต้องชำระ">{money(m.amountPayable)}</PhoneKv>
        <PhoneKv label="รับแล้ว">{money(m.amountPaid)}</PhoneKv>
        {note ? <p className="m-0 text-md text-text-muted">{note}</p> : null}
      </PhoneCard>
    </PhoneSection>
  );
}

// One short line per step, built only from what the deal already carries.
function stepDetail(step, deal) {
  const { documents: d, money: m } = deal;
  const deposits = m.payments.filter((p) => p.kind === 'DEPOSIT');
  switch (step.index) {
    case 1: return d.acceptedQuotation?.number ? `ใบเสนอราคา ${d.acceptedQuotation.number}` : null;
    case 2: {
      if (step.skipped) return 'งานนี้ไม่ต้องเก็บมัดจำ';
      const last = deposits[deposits.length - 1];
      if (!last) return null;
      const total = deposits.reduce((sum, p) => sum + Number(p.amount ?? 0), 0);
      return `รับ ${money(total)}${last.receivedAt ? ` · ${formatThaiDate(last.receivedAt)}` : ''}`;
    }
    case 3: return m.fulfillmentStatus ? fulfilmentStatusLabel(m.fulfillmentStatus).label : null;
    case 4: return d.remainingInvoices.length ? 'ใบแจ้งหนี้ส่วนที่เหลือออกแล้ว' : null;
    default: return m.closeConfirmedAt ? `ยืนยันพร้อมปิดงาน ${formatThaiDate(m.closeConfirmedAt)}` : null;
  }
}

const BADGE = 'grid size-7 flex-none place-items-center rounded-full text-sm font-bold';

export function PhoneSteps({ deal, waiting }) {
  const track = deal.milestoneTrack ?? [];
  const currentIndex = track.find((s) => s.current)?.index ?? 0;
  return (
    <PhoneSection title="ขั้นการเงิน" meta={currentIndex ? `ขั้น ${currentIndex} จาก ${track.length}` : null}>
      <PhoneCard>
        {track.map((step) => {
          const past = currentIndex > 0 && step.index < currentIndex;
          // Passed without a deposit: nothing was done there. Not step.skipped alone, which a pre-portal deposit sets too.
          const passedOver = past && step.index === 2 && hasNoDeposit(deal.money);
          const done = past && !passedOver;
          const now = step.current;
          const detail = stepDetail(step, deal);
          return (
            <div key={step.key} aria-current={now ? 'step' : undefined} className="flex gap-3 border-0 border-t border-solid border-border-subtle px-4 py-3.5 first:border-t-0">
              <span className={cn(BADGE, done && 'bg-success text-surface', now && 'bg-info text-surface', !done && !now && 'bg-surface-subtle text-text-muted')}>
                {done ? <Icon name="check" size={18} /> : step.index}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <b className={cn('text-lg', !done && !now && 'font-semibold text-text-muted')}>{step.label}</b>
                {detail ? <small className="text-sm text-text-muted">{detail}</small> : null}
              </span>
              {now && waiting ? <span className="self-start"><PhonePill tone="warn">รอดำเนินการ</PhonePill></span> : null}
              {passedOver ? <span className="self-start"><PhonePill>ข้าม</PhonePill></span> : null}
            </div>
          );
        })}
      </PhoneCard>
    </PhoneSection>
  );
}

const SOURCE_WORDS = { EXPRESS: 'Express', TAX_INVOICE: 'ใบกำกับ', PRE_PORTAL: 'ก่อนใช้ระบบ' };

export function PhonePayments({ deal }) {
  const payments = deal.money.payments ?? [];
  if (payments.length === 0) return null;
  return (
    <PhoneSection title="รับชำระ" meta={`${payments.length} รายการ`}>
      <PhoneCard>
        {payments.map((p) => (
          <PhoneRow
            key={p.id}
            title={(
              <>
                {paymentRowTitle(p, deal.money)}
                {p.splitFromReceiptId != null ? <> <StatusBadge tone="info">แบ่งจากมัดจำ</StatusBadge></> : null}
              </>
            )}
            lines={[[
              p.receivedAt ? formatThaiDate(p.receivedAt) : null,
              p.receiptRef ? `อ้างอิง ${p.receiptRef}` : null,
              SOURCE_WORDS[p.source] ?? 'บันทึกเอง',
              p.note || null,
            ].filter(Boolean).join(' · ')]}
            trailing={<span className="whitespace-nowrap text-phone-md font-bold tabular-nums">{money(p.amount)}</span>}
          />
        ))}
      </PhoneCard>
    </PhoneSection>
  );
}
