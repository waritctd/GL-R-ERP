// Phone (board H42) blocks of วิเคราะห์ยอดขาย: compact rows, full baht and brand bars instead of the desktop tables.
import { Button } from '../../../components/common/Button.jsx';
import { PHONE_PAD, PhoneCard, PhonePill, PhoneRow, PhoneSection, PhoneKv } from '../../../components/common/phone.jsx';
import { formatMoney } from '../../../utils/format.js';
import { barWidth, num, pct, pctOf, signed } from './insightFormat.js';

/** A row whose first line is label left / value right, with a thin bar under it. */
export function BarRow({ label, value, part, whole, line, trailingLine, ...rest }) {
  return (
    <PhoneRow
      {...rest}
      title={<span className="flex items-baseline justify-between gap-3"><span className="min-w-0">{label}</span><span className="tabular-nums">{value}</span></span>}
      lines={[
        <span key="bar" aria-hidden="true" className="mt-1 block h-1.5 overflow-hidden rounded-pill bg-surface-subtle"><i className="block h-full bg-primary" style={{ width: `${barWidth(part, whole)}%` }} /></span>,
        line ? <span key="line" className="flex items-center justify-between gap-3"><span>{line}</span>{trailingLine}</span> : null,
      ]}
    />
  );
}

export function PhoneMonthPicker({ K, sel, onSelect }) {
  const n = K.months.length;
  const idx = sel === 'now' ? n : sel;
  return (
    <PhoneSection title="รายเดือน" meta="รายรับไม่รวม VAT">
      <PhoneCard className="flex items-center justify-between gap-2 px-2 py-1">
        <Button variant="icon" aria-label="เดือนก่อนหน้า" disabled={idx <= 0} onClick={() => onSelect(sel === 'now' ? n - 1 : sel - 1)}>‹</Button>
        <span className="grid justify-items-center">
          <b className="text-lg">{sel === 'now' ? K.now.label : K.months[sel]}</b>
          <small className="text-sm text-text-muted">เลือกเดือนที่ต้องการดู</small>
        </span>
        <Button variant="icon" aria-label="เดือนถัดไป" disabled={sel === 'now' || sel >= n - 1} onClick={() => onSelect(sel + 1)}>›</Button>
      </PhoneCard>
      {K.now ? (
        <Button variant="secondary" data-testid="insight-month-now" aria-pressed={sel === 'now'} className="min-h-11" onClick={() => onSelect('now')}>ยังไม่จบเดือน</Button>
      ) : null}
    </PhoneSection>
  );
}

const Stat = ({ label, value, caption, danger }) => (
  <div>
    <PhoneKv label={label}><span className={danger ? 'text-danger-dark' : undefined}>{value}</span></PhoneKv>
    {caption ? <small className="text-sm text-text-muted">{caption}</small> : null}
  </div>
);

/** A closed month: lead figure, per-rep bars, forecast vs actual, customer figures and the top customers. */
export function PhoneMonthDetail({ K, sel }) {
  const d = K.monthly[sel];
  const lead = d.reps[0];
  const top = Math.max(0, ...d.reps.map((r) => Number(r.rev) || 0));
  const fc = Array.isArray(d.fc) ? d.fc : [];
  const customers = Array.isArray(d.topc) ? d.topc : [];
  const customerSum = customers.reduce((s, c) => s + (Number(c.amt) || 0), 0);
  return (
    <div className="grid gap-4" data-testid="insight-month-detail">
      <PhoneCard className={PHONE_PAD}>
        <div className="grid gap-0.5">
          <small className="text-sm text-text-muted">รายรับเดือนนี้ (ไม่รวม VAT)</small>
          <b className="text-3xl leading-[1.2] tabular-nums">{formatMoney(d.total)}</b>
          <small className="text-sm text-text-muted">{[lead ? `${lead.rep} ทำ ${pctOf(lead.rev, d.total)}` : null, `${num(d.lines)} ใบเสร็จ`, `${num(d.cust)} ลูกค้า`].filter(Boolean).join(' · ')}</small>
        </div>
        <Stat label="เทียบเดือนก่อน" value={signed(d.mom)} danger={d.mom < 0} caption={sel ? `${K.months[sel - 1]} ${formatMoney(K.monthly_total[sel - 1])}` : 'ไม่มีไฟล์เดือนก่อนหน้า'} />
        <Stat label="เทียบเดือนเดียวกันปีก่อน" value={signed(d.yoy)} danger={d.yoy < 0} caption={d.yoy == null || !K.months[sel - 12] ? 'ไม่มีไฟล์ของปีก่อน' : `${K.months[sel - 12]} ${formatMoney(K.monthly_total[sel - 12])}`} />
        <Stat label="ค่าคอมจ่าย" value={formatMoney(d.comm)} caption={`${pctOf(d.comm, d.total, 2)} ของรายรับ${d.corr ? ` · แจ้งแก้ไข ${d.corr} คน` : ''}`} />
      </PhoneCard>
      <PhoneSection title="รายรับและค่าคอมตามพนักงานขาย">
        <PhoneCard>
          {d.reps.map((r, i) => (
            <BarRow key={`${i}-${r.rep}`} label={r.rep} value={formatMoney(r.rev)} part={r.rev} whole={top} line={`ค่าคอม ${formatMoney(r.comm)}`}
              trailingLine={r.corr ? <PhonePill tone="warn">แจ้งแก้ไข</PhonePill> : <PhonePill tone="ok">OK</PhonePill>} />
          ))}
        </PhoneCard>
      </PhoneSection>
      <PhoneSection title="ประมาณการต้นเดือนเทียบรับจริง" meta="รวม VAT">
        <PhoneCard>
          {fc.length ? fc.map((f, i) => (
            <PhoneRow key={`${i}-${f.rep}`} title={f.rep} lines={[f.xl ? 'จากไฟล์ Excel' : null, `ประมาณการ ${formatMoney(f.fc)} · รับจริง ${formatMoney(f.act)}`]} trailing={<b className="text-phone-md tabular-nums">{pct(f.ratio)}</b>} />
          )) : <p className="m-0 px-4 py-3 text-sm text-text-muted">ไม่มีประมาณการในอีเมลต้นเดือนของเดือนนี้</p>}
        </PhoneCard>
      </PhoneSection>
      <PhoneSection title="ลูกค้าและใบเสร็จ">
        <PhoneCard className={PHONE_PAD}>
          <Stat label="5 รายใหญ่สุด" value={num(d.top5, '%')} caption="ของรายรับเดือนนี้" />
          <Stat label="รายใหญ่สุดรายเดียว" value={num(d.top1, '%')} caption="ของรายรับเดือนนี้" />
          <Stat label="ใบเสร็จเกิน 500,000" value={num(d.big, ' ใบ')} caption={`ใบเสร็จกลาง ๆ ${formatMoney(d.med)}`} />
        </PhoneCard>
      </PhoneSection>
      {customers.length ? (
        <PhoneSection title={`ลูกค้ารายใหญ่ของเดือน ${K.months[sel]}`} meta={`รวม ${customers.length} รายนี้ ${pctOf(customerSum, d.total, 1)}`}>
          <PhoneCard data-testid="insight-customers-month">
            {customers.map((c, i) => (
              <PhoneRow key={`${c.name}-${i}`} title={`${i + 1}. ${c.name}`} lines={[`${num(c.n)} ใบเสร็จ · สัดส่วน ${num(c.share, '%')}`, c.reps]} trailing={<b className="text-phone-md tabular-nums">{formatMoney(c.amt)}</b>} />
            ))}
          </PhoneCard>
          <p className="m-0 px-1 text-sm text-text-muted">ชื่อลูกค้าเป็นข้อมูลภายใน ห้ามส่งต่อนอก GL&amp;R</p>
        </PhoneSection>
      ) : null}
    </div>
  );
}
