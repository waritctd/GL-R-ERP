import { Button } from '../../../components/common/Button.jsx';
import { StatusBadge } from '../../../components/common/StatusBadge.jsx';
import { PhoneCard } from '../../../components/common/phone.jsx';
import { useIsMobile } from '../../../hooks/useIsMobile.js';
import { PhoneMonthDetail, PhoneMonthPicker } from './insightPhone.jsx';
import { Figure } from '../dashboardParts.jsx';
import { FigureBand, InsightPanel, InsightTable, Pad, ProgressBar, Small, Td } from './insightParts.jsx';
import { barWidth, ml, num, pct, pctOf, ratio, signed } from './insightFormat.js';
import { cn } from '../../../utils/cn.js';
import { formatMoney } from '../../../utils/format.js';

const ratioTone = (r) => (r >= 0.8 && r <= 1.2 ? 'success' : r >= 0.5 && r <= 2 ? 'warning' : 'danger');

/** Clickable monthly revenue columns + prev/next. `sel` is a month index or 'now'. */
/** `chip`: the source chip (spec 0020), shown in the panel header, or above the picker on a phone. */
export function MonthPicker({ K, sel, onSelect, chip = null }) {
  const isMobile = useIsMobile();
  const n = K.months.length;
  // The same month a year earlier, when the snapshot reaches that far back (spec 0018).
  const prevYear = (i) => (i >= 12 && typeof K.monthly_total[i - 12] === 'number' ? K.monthly_total[i - 12] : null);
  const max = Math.max(0, ...K.monthly_total);
  const idx = sel === 'now' ? n : sel;
  const columns = (
      <Pad>
        <div className="flex h-40 items-end gap-1.5">
          {K.monthly_total.map((v, i) => (
            <button
              key={`${i}-${K.months[i]}`}
              type="button"
              data-testid={`insight-month-${i}`}
              aria-pressed={sel === i}
              aria-label={`${K.months[i]} ${ml(v)}${prevYear(i) != null ? ` · ปีก่อน ${ml(prevYear(i))}` : ''}`}
              title={`${K.months[i]}: ${ml(v)}${prevYear(i) != null ? ` · ปีก่อน ${ml(prevYear(i))}` : ''}`}
              onClick={() => onSelect(i)}
              className="group relative flex h-full min-w-0 flex-1 items-end border-0 bg-transparent p-0"
            >
              <span
                aria-hidden="true"
                data-testid={`insight-month-bar-${i}`}
                className={cn('insight-grow-y block w-full rounded-t', sel === i ? 'bg-primary' : 'bg-primary/40 group-hover:bg-primary/60')}
                style={{ height: `${barWidth(v, max)}%` }}
              />
              {prevYear(i) != null ? (
                <span aria-hidden="true" data-testid={`insight-month-prev-${i}`} className="absolute -inset-x-0.5 h-0.5 rounded-pill bg-text"
                  style={{ bottom: `${barWidth(prevYear(i), max)}%` }} />
              ) : null}
            </button>
          ))}
        </div>
        <div className="mt-1 flex gap-1.5 text-center text-2xs text-text-muted">
          {K.months.map((m, i) => <span key={`${i}-${m}`} data-testid={`insight-month-label-${i}`} className={cn('min-w-0 flex-1', sel === i && 'font-extrabold text-primary', sel !== i && i % 3 !== 0 && 'mobile:sr-only')}>{m.split(' ')[0]}</span>)}
        </div>
      </Pad>
  );
  if (isMobile) {
    return (
      <div className="grid gap-2">
        {chip ? <div className="flex justify-end">{chip}</div> : null}
        <PhoneMonthPicker K={K} sel={sel} onSelect={onSelect} />
        <PhoneCard>{columns}</PhoneCard>
      </div>
    );
  }
  return (
    <InsightPanel
      id="months"
      title="รายรับรายเดือน"
      side={(
        <span className="flex items-center gap-2">
          {chip}
          <Button variant="secondary" aria-label="เดือนก่อนหน้า" disabled={idx <= 0} onClick={() => onSelect(sel === 'now' ? n - 1 : sel - 1)}>‹</Button>
          <Button variant="secondary" aria-label="เดือนถัดไป" disabled={sel === 'now' || sel >= n - 1} onClick={() => onSelect(sel + 1)}>›</Button>
          {K.now ? (
            <button
              type="button"
              data-testid="insight-month-now"
              aria-pressed={sel === 'now'}
              onClick={() => onSelect('now')}
              className={cn('min-h-8 rounded-pill border px-3 text-xs font-bold', sel === 'now' ? 'border-primary bg-primary text-surface' : 'border-border bg-surface text-text-secondary')}
            >
              ยังไม่จบเดือน
            </button>
          ) : null}
        </span>
      )}
      foot={`รายรับไม่รวม VAT หน่วยล้านบาท · กดแท่งเพื่อดูเดือนนั้น${n > 12 ? ' · เส้นดำคือเดือนเดียวกันปีก่อน' : ''}`}
    >
      {columns}
    </InsightPanel>
  );
}

/** Top customers (of a month or of the year): # / ลูกค้า / amount / share bar / % / receipts / reps, as the prototype's custList. */
export function CustomerList({ id, title, side, rows, total, testId }) {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const top = rows[0]?.amt;
  const sum = rows.reduce((s, c) => s + (Number(c.amt) || 0), 0);
  return (
    <InsightPanel id={id} data-testid={testId} title={title} side={side} foot={`รวม ${rows.length} รายนี้คิดเป็น ${pctOf(sum, total, 1)} ของรายรับช่วงนี้ · ชื่อลูกค้าเป็นข้อมูลภายใน ห้ามส่งต่อนอก GL&R`}>
      <InsightTable cols={[['#'], ['ลูกค้า'], ['ยอดรับ (ไม่รวม VAT)', true], ['สัดส่วน'], ['%', true], ['ใบเสร็จ', true], ['พนักงานขาย']]}>
        {rows.map((c, i) => (
          <tr key={`${c.name}-${i}`}>
            <Td>{i + 1}</Td>
            <Td><b>{c.name}</b></Td>
            <Td right>{formatMoney(c.amt)}</Td>
            <Td><ProgressBar part={c.amt} whole={top} label={`${c.name ?? '—'}: ${num(c.share, '%')}`} /></Td>
            <Td right>{num(c.share, '%')}</Td>
            <Td right>{num(c.n)}</Td>
            <Td>{c.reps ?? '—'}</Td>
          </tr>
        ))}
      </InsightTable>
    </InsightPanel>
  );
}

/** A closed month: figures, per-rep table, forecast vs actual, customer figures, top customers. */
export function MonthDetail({ K, sel }) {
  const isMobile = useIsMobile();
  if (isMobile) return <PhoneMonthDetail K={K} sel={sel} />;
  const d = K.monthly[sel];
  const lead = d.reps[0];
  const top = Math.max(0, ...d.reps.map((r) => Number(r.rev) || 0));
  const fc = Array.isArray(d.fc) ? d.fc : [];
  return (
    <div className="grid gap-[18px]" data-testid="insight-month-detail">
      <InsightPanel title={K.months[sel]} side={`${num(d.lines)} ใบเสร็จ · ${num(d.cust)} ลูกค้า`}>
        <FigureBand>
          <Figure lead label="รายรับเดือนนี้ (ไม่รวม VAT)" value={formatMoney(d.total)} caption={lead ? `${lead.rep} ทำ ${pctOf(lead.rev, d.total)} ของเดือน` : ''} />
          <Figure danger={d.mom < 0} label="เทียบเดือนก่อน" value={signed(d.mom)} caption={sel ? `${K.months[sel - 1]} ${ml(K.monthly_total[sel - 1])}` : 'ไม่มีไฟล์เดือนก่อนหน้า'} />
          <Figure danger={d.yoy < 0} label="เทียบเดือนเดียวกันปีก่อน" value={signed(d.yoy)} caption={d.yoy == null || !K.months[sel - 12] ? 'ไม่มีไฟล์ของปีก่อน' : `${K.months[sel - 12]} ${ml(K.monthly_total[sel - 12])}`} />
          <Figure label="ค่าคอมจ่าย" value={formatMoney(d.comm)} caption={`${pctOf(d.comm, d.total, 2)} ของรายรับ${d.corr ? ` · แจ้งแก้ไข ${d.corr} คน` : ''}`} />
        </FigureBand>
      </InsightPanel>
      <div className="grid grid-cols-2 items-start gap-[18px] nav-drawer:grid-cols-1">
        <InsightPanel title="รายรับและค่าคอมตามพนักงานขาย">
          <InsightTable cols={[['พนักงานขาย'], ['รายรับ', true], ['สัดส่วน'], ['ค่าคอม', true], ['สถานะ']]}>
            {d.reps.map((r, i) => (
              <tr key={`${i}-${r.rep}`}>
                <Td><b>{r.rep}</b></Td><Td right>{formatMoney(r.rev)}</Td>
                <Td><ProgressBar part={r.rev} whole={top} label={`${r.rep}: ${pctOf(r.rev, d.total)} ของเดือน`} /></Td>
                <Td right>{formatMoney(r.comm)}</Td>
                <Td>{r.corr ? <StatusBadge tone="warning">แจ้งแก้ไข</StatusBadge> : <StatusBadge tone="success">OK</StatusBadge>}</Td>
              </tr>
            ))}
          </InsightTable>
        </InsightPanel>
        <div className="grid gap-[18px]">
          <InsightPanel title="ประมาณการต้นเดือนเทียบรับจริง" side="รวม VAT">
            {fc.length ? (
              <InsightTable cols={[['พนักงานขาย'], ['ประมาณการ', true], ['รับจริง', true], ['% ที่รับได้', true]]}>
                {fc.map((f, i) => (
                  <tr key={`${i}-${f.rep}`}>
                    <Td><b>{f.rep}</b>{f.xl ? <Small>จากไฟล์ Excel</Small> : null}</Td>
                    <Td right>{formatMoney(f.fc)}</Td><Td right>{formatMoney(f.act)}</Td>
                    <Td right><StatusBadge tone={ratioTone(f.ratio)}>{pct(f.ratio)}</StatusBadge></Td>
                  </tr>
                ))}
              </InsightTable>
            ) : <Pad><p className="m-0 text-sm text-text-muted">ไม่มีประมาณการในอีเมลต้นเดือนของเดือนนี้</p></Pad>}
          </InsightPanel>
          <InsightPanel title="ลูกค้าและใบเสร็จ">
            <FigureBand>
              <Figure label="5 รายใหญ่สุด" value={num(d.top5, '%')} caption="ของรายรับเดือนนี้" />
              <Figure label="รายใหญ่สุดรายเดียว" value={num(d.top1, '%')} caption="ของรายรับเดือนนี้" />
              <Figure label="ใบเสร็จเกิน 500,000" value={num(d.big, ' ใบ')} caption={`ใบเสร็จกลาง ๆ ${formatMoney(d.med)}`} />
            </FigureBand>
          </InsightPanel>
        </div>
      </div>
      <CustomerList id="mtopc" testId="insight-customers-month" title={`ลูกค้ารายใหญ่ของเดือน ${K.months[sel]}`} side={`${d.topc?.length ?? 0} อันดับแรก`} rows={d.topc} total={d.total} />
    </div>
  );
}

/** The month in progress, from the weekly e-mails: forecast vs what has been received so far. */
export function NowDetail({ now }) {
  const rows = Array.isArray(now.rows) ? now.rows : [];
  const reported = rows.filter((r) => r.recv != null);
  const fc = reported.reduce((s, r) => s + (Number(r.fc) || 0), 0);
  const rc = reported.reduce((s, r) => s + (Number(r.recv) || 0), 0);
  return (
    <div data-testid="insight-now-detail">
      <InsightPanel title={<>{now.label} {now.asof ? <StatusBadge tone="info">ข้อมูล ณ {now.asof}</StatusBadge> : null}</>} side="จากอีเมลรายงานประจำสัปดาห์ล่าสุด" foot="ตัวเลขเดือนนี้ยังไม่ผ่านการตรวจกับไฟล์ค่าคอม">
        <FigureBand>
          <Figure lead label="รับเงินแล้ว (รวม VAT)" value={formatMoney(rc)} caption={`${reported.length} คนที่รายงานตัวเลข`} />
          <Figure label="ประมาณการทั้งเดือน" value={formatMoney(fc)} caption="ตามที่เซลส์ประมาณเอง" />
          <Figure label="รับแล้วต่อประมาณการ" value={pctOf(rc, fc)} caption="เฉพาะคนที่รายงาน" />
          <Figure label="ยังต้องรับอีก" value={formatMoney(fc - rc)} caption="ถ้าจะถึงประมาณการ" />
        </FigureBand>
        <InsightTable testId="insight-now-table" cols={[['พนักงานขาย'], ['ประมาณการทั้งเดือน', true], ['รับแล้ว', true], ['ความคืบหน้า'], ['%', true]]}>
          {rows.map((r, i) => (r.recv != null ? (
            <tr key={`${i}-${r.rep}`}>
              <Td><b>{r.rep}</b></Td><Td right>{formatMoney(r.fc)}</Td><Td right>{formatMoney(r.recv)}</Td>
              <Td><ProgressBar part={r.recv} whole={r.fc} label={`${r.rep}: ${pctOf(r.recv, r.fc)}`} /></Td>
              <Td right>{ratio(r.recv, r.fc) != null && ratio(r.recv, r.fc) < 0.1 ? <StatusBadge tone="danger">{pctOf(r.recv, r.fc, 1)}</StatusBadge> : pctOf(r.recv, r.fc)}</Td>
            </tr>
          ) : (
            <tr key={`${i}-${r.rep}`}>
              <Td><b>{r.rep}</b></Td><Td right>{formatMoney(r.fc)}</Td>
              <Td colSpan={3} className="text-text-muted">ยังไม่มียอดที่รับแล้วในรายงาน</Td>
            </tr>
          )))}
        </InsightTable>
      </InsightPanel>
    </div>
  );
}

/** The selected month in one line under the chart, and the switch that opens its detail (closed by default). */
export function MonthSummary({ K, sel, open, onToggle }) {
  const isNow = sel === 'now';
  const label = isNow ? K.now.label : K.months[sel];
  const d = isNow ? null : K.monthly[sel];
  const prev = !isNow && sel >= 12 ? K.monthly_total[sel - 12] : null;
  return (
    <div data-testid="insight-month-summary" className="flex flex-wrap items-center gap-x-7 gap-y-2 rounded-md border border-border bg-surface-muted px-4 py-3">
      <div>
        <div className="text-xs font-bold text-text-muted">{isNow ? `${label} (ยังไม่จบเดือน)` : `รายรับ ${label}`}</div>
        <div className="text-xl font-bold tabular-nums">{isNow ? 'ดูตัวเลขที่รายงานแล้ว' : ml(d.total)}</div>
      </div>
      {!isNow ? (
        <div>
          <div className="text-xs font-bold text-text-muted">เทียบเดือนเดียวกันปีก่อน</div>
          <div className={cn('text-md font-bold tabular-nums', d.yoy < 0 ? 'text-danger-dark' : 'text-text')}>
            {signed(d.yoy)}{typeof prev === 'number' ? <span className="ml-1.5 text-xs font-normal text-text-muted">จาก {ml(prev)}</span> : null}
          </div>
        </div>
      ) : null}
      <Button variant="secondary" className="ml-auto" aria-expanded={open} aria-controls="insight-month-detail-region" onClick={onToggle}>
        {open ? 'ซ่อนรายละเอียดเดือนนี้' : 'ดูรายละเอียดเดือนนี้'}
      </Button>
    </div>
  );
}
