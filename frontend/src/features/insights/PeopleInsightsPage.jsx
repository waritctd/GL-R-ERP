import { useEffect, useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { PageStack } from '../../components/common/Layout.jsx';
import { Skeleton } from '../../components/common/Skeleton.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { Tabs } from '../../components/common/Tabs.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { PHONE_PAD, PhoneCard, PhoneChips, PhoneKv, PhonePill, PhoneRow, PhoneSection } from '../../components/common/phone.jsx';
import { PhoneHeader } from '../../components/layout/PhoneShell.jsx';
import { formatThaiDate } from '../../utils/format.js';
import { cn } from '../../utils/cn.js';
import { Figure } from '../dashboard/dashboardParts.jsx';
import { Bars, FigureBand, InsightPanel, InsightTable, Pad, ProgressBar, Small, Td } from '../dashboard/insight/insightParts.jsx';
import { barWidth, pctOf } from '../dashboard/insight/insightFormat.js';
import { MONTH_LABELS, latestMonthIndex, monthKey, monthTotals, personRows, summarise, teamRows } from './peopleInsightsAggregate.js';

const days = (v) => (v ? `${Number(v.toFixed(2))}` : '0');
const clock = (mins) => (mins == null ? '—' : `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(Math.round(mins % 60)).padStart(2, '0')}`);
const LOAD_FAILED = 'โหลดข้อมูลไม่สำเร็จ';
const LOAD_FAILED_KEPT = `${LOAD_FAILED} · กำลังแสดงข้อมูลที่โหลดได้ล่าสุด`;
const EXEMPT_NOTE = 'ไม่นับเวลาเข้างาน';

const Name = ({ p }) => <><b>{p.nick}</b>{p.active ? null : <span className="ml-1.5 text-2xs font-normal text-text-muted">พ้นสภาพ</span>}</>;

function MonthColumns({ totals, year, years, sel, onSelect, onYear }) {
  const at = years.indexOf(year);
  const max = Math.max(0, ...totals);
  return (
    <InsightPanel title={`วันลารายเดือน ปี ${year + 543}`} side={(
      <span className="flex items-center gap-2">
        <Button variant="secondary" aria-label="ปีก่อนหน้า" disabled={at <= 0} onClick={() => onYear(years[at - 1])}>‹</Button>
        <Button variant="secondary" aria-label="ปีถัดไป" disabled={at < 0 || at >= years.length - 1} onClick={() => onYear(years[at + 1])}>›</Button>
        กดแท่งเพื่อดูเดือนนั้น
      </span>
    )} foot="นับเฉพาะใบลาที่อนุมัติแล้ว หน่วยเป็นวัน">
      <Pad>
        <div className="flex h-40 items-end gap-1.5">
          {totals.map((v, i) => (
            <button key={MONTH_LABELS[i]} type="button" aria-pressed={sel === i} aria-label={`${MONTH_LABELS[i]} ${days(v)} วัน`} title={`${MONTH_LABELS[i]}: ${days(v)} วัน`} onClick={() => onSelect(i)} className="group flex h-full min-w-0 flex-1 items-end border-0 bg-transparent p-0">
              <span aria-hidden="true" className={cn('insight-grow-y block w-full rounded-t', sel === i ? 'bg-primary' : 'bg-primary/40 group-hover:bg-primary/60')} style={{ height: `${barWidth(v, max)}%` }} />
            </button>
          ))}
        </div>
        <div className="mt-1 flex gap-1.5 text-center text-2xs text-text-muted">
          {totals.map((_, i) => <span key={MONTH_LABELS[i]} className={cn('min-w-0 flex-1', sel === i && 'font-extrabold text-primary')}>{MONTH_LABELS[i]}</span>)}
        </div>
      </Pad>
    </InsightPanel>
  );
}

function Findings({ rows, year }) {
  if (!rows.length) return null;
  return (
    <InsightPanel title="สิ่งที่ควรดู" side={`ตั้งแต่ต้นปี ${year + 543}`}>
      <ul className="m-0 list-none p-0">
        {rows.map(([dot, head, detail]) => (
          <li key={head} className="flex gap-3 border-b border-border-subtle px-5 py-3 last:border-b-0 mobile:px-3.5">
            <span aria-hidden="true" className={cn('mt-1.5 size-2 shrink-0 rounded-full', dot)} />
            <div className="min-w-0"><strong className="block text-sm">{head}</strong><span className="text-xs text-text-muted">{detail}</span></div>
          </li>
        ))}
      </ul>
    </InsightPanel>
  );
}

function buildFindings(people, year, quota) {
  const out = [];
  people.filter((p) => p.scanDays >= 20 && p.late / p.scanDays >= 0.3).sort((a, b) => b.late / b.scanDays - a.late / a.scanDays).slice(0, 3)
    .forEach((p) => out.push(['bg-danger', `${p.nick} มาสาย ${p.late} จาก ${p.scanDays} วันที่สแกน`, `รวม ${p.lateMin} นาที · เข้างานเฉลี่ย ${clock(p.avgIn)}`]));
  [['PERSONAL', 'ลากิจ'], ['SICK', 'ลาป่วย']].forEach(([code, name]) => {
    if (quota[code] == null) return;
    people.filter((p) => (p.quotaUsed[code] || 0) > quota[code])
      .forEach((p) => out.push(['bg-warning', `${p.nick} ${name}เกินสิทธิ์`, `ใช้ ${days(p.quotaUsed[code])} จาก ${days(quota[code])} วัน`]));
  });
  if (year.byType.SICK) out.push(['bg-text-muted', `ลาป่วย ${pctOf(year.sickEdge, year.byType.SICK)} เริ่มวันจันทร์ ศุกร์ หรือเสาร์`, `${days(year.sickEdge)} จาก ${days(year.byType.SICK)} วัน`]);
  if (year.noOut) out.push(['bg-text-muted', `ไม่สแกนออก ${year.noOut} ครั้ง`, `จาก ${year.scanDays} วันที่สแกนเข้า`]);
  if (year.lateFiled) out.push(['bg-text-muted', `ส่งใบลาหลังวันลา ${year.lateFiled} ใบ`, 'ไม่นับลาป่วย และรายการที่ฝ่ายบุคคลบันทึกย้อนหลัง']);
  return out;
}

const FINDING_TAG = { 'bg-danger': ['bad', 'มาสาย'], 'bg-warning': ['warn', 'เกินสิทธิ์'], 'bg-text-muted': ['neutral', 'ข้อสังเกต'] };
const Meter = ({ part, whole }) => (
  <span aria-hidden="true" className="mt-1 block h-1.5 overflow-hidden rounded-pill bg-surface-subtle"><i className="block h-full bg-primary" style={{ width: `${barWidth(part, whole)}%` }} /></span>
);
const BarRow = ({ label, value, part, whole, line, ...rest }) => (
  <PhoneRow
    {...rest}
    title={<span className="flex items-baseline justify-between gap-3"><span className="min-w-0">{label}</span><span className="tabular-nums">{value}</span></span>}
    lines={[line, <Meter key="bar" part={part} whole={whole} />]}
  />
);

/** H43: the same figures as the desktop report, as a month stepper over compact rows. */
function PhoneReport({ data, cur, prev, month, last, totals, onSelect, onYear, monthPeople, yearPeople, exemptPeople, lateFolk, typeRows, findings, teams, quota }) {
  const [allMonths, setAllMonths] = useState(false);
  const years = data.years ?? [data.year];
  const at = years.indexOf(data.year);
  const yearBE = data.year + 543;
  const top = Math.max(0, ...totals);
  const from = Math.max(0, Math.min(month - 1, totals.length - 3));
  const months = totals.map((v, i) => [i, v]).slice(allMonths ? 0 : from, allMonths ? totals.length : from + 3);
  const leaveTop = Math.max(0, ...monthPeople.map((p) => p.leaveDays));
  const typeTop = Math.max(0, ...typeRows.map((r) => r[1]));
  const lateRate = cur.late > 0 && cur.late / cur.scanDays >= 0.1;
  const leavers = monthPeople.filter((p) => p.leaveDays > 0).sort((a, b) => b.leaveDays - a.leaveDays);
  const scanners = monthPeople.filter((p) => p.scanDays > 0).sort((a, b) => b.late - a.late || a.nick.localeCompare(b.nick, 'th'));
  const over = (p) => ['SICK', 'PERSONAL'].some((t) => quota[t] != null && (p.quotaUsed[t] || 0) > quota[t]);
  const used = (p, t) => `${days(p.quotaUsed[t] || 0)}${quota[t] == null ? '' : ` จาก ${days(quota[t])}`} วัน`;
  const empty = (text) => <p className="m-0 px-4 py-3 text-sm text-text-muted">{text}</p>;
  const note = (text) => <p className="m-0 px-1 text-sm text-text-muted">{text}</p>;
  return (
    <>
      <PhoneSection title={`${MONTH_LABELS[month]} ${yearBE}`} meta={`${data.people.length} คน`}>
        <PhoneCard className="flex items-center justify-between gap-2 px-2 py-1">
          <Button variant="icon" aria-label="ปีก่อนหน้า" disabled={at <= 0} onClick={() => onYear(years[at - 1])}>‹</Button>
          <b className="text-lg">วันลารายเดือน ปี {yearBE}</b>
          <Button variant="icon" aria-label="ปีถัดไป" disabled={at < 0 || at >= years.length - 1} onClick={() => onYear(years[at + 1])}>›</Button>
        </PhoneCard>
        <PhoneCard className={PHONE_PAD}>
          <div className="grid gap-0.5" data-testid="fig-leave">
            <small className="text-sm text-text-muted">วันลารวม</small>
            <b className="text-3xl leading-[1.2] tabular-nums">{days(cur.leaveDays)} วัน</b>
            <small className="text-sm text-text-muted">{prev ? `${MONTH_LABELS[month - 1]} ${days(prev.leaveDays)} วัน` : 'ไม่มีเดือนก่อนหน้า'}</small>
          </div>
          <div>
            <PhoneKv label="ลาป่วย">{days(cur.byType.SICK || 0)} วัน</PhoneKv>
            <small className="text-sm text-text-muted">{pctOf(cur.byType.SICK || 0, cur.leaveDays)} ของวันลาเดือนนี้</small>
          </div>
          <div data-testid="fig-late">
            <PhoneKv label={<span className="inline-flex items-center gap-2">มาสาย{lateRate ? <PhonePill tone="warn">ควรดู</PhonePill> : null}</span>}>{cur.late} ครั้ง</PhoneKv>
            <small className="text-sm text-text-muted">{lateFolk} คน · {pctOf(cur.late, cur.scanDays)} ของวันที่สแกน</small>
          </div>
          <div>
            <PhoneKv label="ไม่สแกนออก">{cur.noOut} ครั้ง</PhoneKv>
            <small className="text-sm text-text-muted">กลับก่อนเวลา {cur.early} ครั้ง</small>
          </div>
        </PhoneCard>
        {note('นับเฉพาะใบลาที่อนุมัติแล้ว หน่วยเป็นวัน · เลือกเดือนที่ต้องการดู')}
        <PhoneCard>
          {months.map(([i, v]) => (
            <BarRow key={MONTH_LABELS[i]} onClick={() => onSelect(i)} aria-pressed={i === month} label={`${MONTH_LABELS[i]}${i === month ? ' (เดือนที่เลือก)' : ''}`} value={`${days(v)} วัน`} part={v} whole={top} />
          ))}
          {!allMonths && last > 2 ? <PhoneRow onClick={() => setAllMonths(true)} className="min-h-12" title={<span className="text-phone-md text-link">ดูเดือนอื่น</span>} /> : null}
        </PhoneCard>
      </PhoneSection>
      {findings.length ? (
        <PhoneSection title="สิ่งที่ควรดู" meta={`ตั้งแต่ต้นปี ${yearBE}`}>
          <PhoneCard>
            {findings.map(([dot, head, detail]) => (
              <PhoneRow key={head} title={head} lines={[detail]} trailing={<PhonePill tone={FINDING_TAG[dot][0]}>{FINDING_TAG[dot][1]}</PhonePill>} />
            ))}
          </PhoneCard>
        </PhoneSection>
      ) : null}
      <PhoneSection title="การลารายคน" meta={MONTH_LABELS[month]}>
        <PhoneCard>
          {cur.leaveDays === 0 ? empty('ไม่มีการลาในเดือนนี้') : leavers.map((p) => (
            <BarRow key={p.employeeId} label={<Name p={p} />} value={`${days(p.leaveDays)} วัน`} part={p.leaveDays} whole={leaveTop} line={`${p.code} · ป่วย ${days(p.byType.SICK || 0)} · กิจ ${days(p.byType.PERSONAL || 0)} · พักร้อน ${days(p.byType.VACATION || 0)}`} />
          ))}
        </PhoneCard>
      </PhoneSection>
      <PhoneSection title="เวลาเข้างานรายคน" meta={MONTH_LABELS[month]}>
        <PhoneCard data-testid="checkin-table">
          {scanners.map((p) => (
            <PhoneRow
              key={p.employeeId}
              title={<Name p={p} />}
              lines={[`${p.code} · วันที่สแกน ${p.scanDays} · เข้างานเฉลี่ย ${clock(p.avgIn)}`, `สาย ${p.late} ครั้ง · รวม ${p.lateMin || 0} นาที`]}
              trailing={p.late ? <PhonePill tone={p.late / p.scanDays >= 0.3 ? 'bad' : 'warn'}>สาย {p.late}</PhonePill> : <PhonePill tone="ok">ตรงเวลา</PhonePill>}
            />
          ))}
          {exemptPeople.map((p) => <PhoneRow key={p.employeeId} title={<Name p={p} />} lines={[p.code, EXEMPT_NOTE]} />)}
          {cur.scanDays === 0 && !exemptPeople.length ? empty('ไม่มีข้อมูลสแกนในเดือนนี้') : null}
        </PhoneCard>
        {note('สาย = เข้างานหลังเวลาผ่อนผัน 15 นาทีของตารางงาน · เวลาเฉลี่ยนับเฉพาะวันที่สแกนเข้าก่อนเที่ยง · พนักงานที่ได้รับยกเว้น (เช่น พนักงานขายนอกสถานที่) ไม่นับสายและไม่นับการสแกนออก')}
      </PhoneSection>
      {typeRows.length ? (
        <PhoneSection title="วันลาตามประเภท" meta={MONTH_LABELS[month]}>
          <PhoneCard>{typeRows.map(([name, d, text]) => <BarRow key={name} label={name} value={text} part={d} whole={typeTop} />)}</PhoneCard>
        </PhoneSection>
      ) : null}
      {teams.length ? (
        <PhoneSection title="เทียบตามสายงาน" meta={`ตั้งแต่ต้นปี ${yearBE}`}>
          <PhoneCard>
            {teams.map((t) => (
              <PhoneRow
                key={t.id}
                title={t.label}
                lines={[`${t.n} คน · ลาป่วยต่อคน ${t.n ? days((t.byType.SICK || 0) / t.n) : '—'} วัน`, `${t.heads.join(' + ')} · มาสาย ${t.late} (${pctOf(t.late, t.scanDays)})`]}
                trailing={<b className="text-phone-md tabular-nums">{t.n ? days(t.leaveDays / t.n) : '—'} วัน/คน</b>}
              />
            ))}
          </PhoneCard>
          {note('สายงาน = ผู้ใต้บังคับบัญชาทุกระดับตามช่อง “รายงานต่อ” ในทะเบียนพนักงาน')}
        </PhoneSection>
      ) : null}
      <PhoneSection title="สิทธิ์ลาที่ใช้ไป" meta={`ปี ${yearBE}`}>
        <PhoneCard data-testid="quota-table">
          {[...yearPeople].sort((a, b) => b.leaveDays - a.leaveDays).map((p) => (
            <PhoneRow
              key={p.employeeId}
              title={<Name p={p} />}
              lines={[p.code, `ลาป่วย ${used(p, 'SICK')} · ลากิจ ${used(p, 'PERSONAL')}`, `พักร้อน ${days(p.quotaUsed.VACATION || 0)} · ไม่รับค่าจ้าง ${days(p.unpaid)} · มาสายทั้งปี ${p.timeExempt ? '—' : p.late}`]}
              trailing={over(p) ? <PhonePill tone="warn">เกินสิทธิ์</PhonePill> : <PhonePill tone="ok">ในสิทธิ์</PhonePill>}
            />
          ))}
        </PhoneCard>
        {note('ลาพักร้อนแสดงเฉพาะวันที่ใช้ เพราะสิทธิ์แต่ละคนรวมยอดยกมาไม่เท่ากัน')}
      </PhoneSection>
    </>
  );
}

function Report({ data, scope, onScope, onYear, busy, failed }) {
  const isMobile = useIsMobile();
  const [picked, setPicked] = useState(null);
  const last = latestMonthIndex(data);
  const month = Math.min(picked ?? last, last);
  const key = monthKey(data.year, month);
  const yearBE = data.year + 543;
  const quota = Object.fromEntries(data.leaveTypes.map((t) => [t.code, Number(t.annualQuotaDays)]));
  const typeName = Object.fromEntries(data.leaveTypes.map((t) => [t.code, t.nameTh]));
  const withQuota = (name, code) => (quota[code] == null ? name : `${name} (จาก ${days(quota[code])})`);

  const cur = summarise(data, null, key);
  const prev = month > 0 ? summarise(data, null, monthKey(data.year, month - 1)) : null;
  const year = summarise(data, null, null);
  const monthPeople = personRows(data, null, key);
  const yearPeople = personRows(data, null, null);
  const exemptPeople = monthPeople.filter((p) => p.timeExempt);
  const lateFolk = monthPeople.filter((p) => p.late > 0).length;
  const leaveTop = Math.max(0, ...monthPeople.map((p) => p.leaveDays));
  const typeRows = Object.entries(cur.byType).sort((a, b) => b[1] - a[1]).map(([t, d]) => [typeName[t] ?? t, d, `${days(d)} วัน`]);
  const teams = teamRows(data);

  return (
    <PageStack>
      {isMobile ? (
        <>
          <PhoneHeader title="การลาและเวลาเข้างาน" back={{ to: '/menu', label: 'เมนู' }} />
          {data.scopes.length > 1 ? <PhoneChips label="ขอบเขตข้อมูล" scroll items={data.scopes.map((x) => ({ id: x.id, label: x.label }))} value={scope ?? data.scope.id} onChange={onScope} /> : null}
          <p className="m-0 px-1 text-md text-text-muted">{data.scope.label}{data.asOf ? ` · ข้อมูล ณ ${formatThaiDate(data.asOf)}` : ''}</p>
        </>
      ) : (
      <PageHeader
        title={TITLE}
        subtitle={busy ? (data.scopes.find((s) => s.id === (scope ?? data.scope.id))?.label ?? data.scope.label) : data.scope.label}
        actions={data.scopes.length > 1
          ? <Tabs items={data.scopes} value={scope ?? data.scope.id} onChange={onScope} ariaLabel="ขอบเขตข้อมูล" idPrefix="people-scope" onSurface />
          : null}
      />
      )}
      {failed ? <p role="alert" className="m-0 text-sm text-danger">{LOAD_FAILED_KEPT}</p> : null}
      <div className={cn('grid gap-[18px]', busy && 'opacity-50')} data-testid="people-insights" aria-busy={busy}>
        {isMobile ? (
          <PhoneReport
            data={data} cur={cur} prev={prev} month={month} last={last} totals={monthTotals(data, null, last + 1)}
            onSelect={setPicked} onYear={(y) => { setPicked(null); onYear(y); }} monthPeople={monthPeople} yearPeople={yearPeople}
            exemptPeople={exemptPeople} lateFolk={lateFolk} typeRows={typeRows} findings={buildFindings(yearPeople, year, quota)} teams={teams} quota={quota}
          />
        ) : (<>
        {data.asOf && !isMobile ? <small className="text-xs text-text-muted">ข้อมูล ณ {formatThaiDate(data.asOf)}</small> : null}
        <MonthColumns totals={monthTotals(data, null, last + 1)} year={data.year} years={data.years ?? [data.year]} sel={month} onSelect={setPicked} onYear={(y) => { setPicked(null); onYear(y); }} />
        <InsightPanel title={`${MONTH_LABELS[month]} ${yearBE}`} side={`${data.people.length} คน`}>
          <FigureBand>
            <Figure testId="fig-leave" lead label="วันลารวม" value={`${days(cur.leaveDays)} วัน`} caption={prev ? `${MONTH_LABELS[month - 1]} ${days(prev.leaveDays)} วัน` : 'ไม่มีเดือนก่อนหน้า'} />
            <Figure label="ลาป่วย" value={`${days(cur.byType.SICK || 0)} วัน`} caption={`${pctOf(cur.byType.SICK || 0, cur.leaveDays)} ของวันลาเดือนนี้`} />
            <Figure testId="fig-late" danger={cur.late > 0 && cur.late / cur.scanDays >= 0.1} label="มาสาย" value={`${cur.late} ครั้ง`} caption={`${lateFolk} คน · ${pctOf(cur.late, cur.scanDays)} ของวันที่สแกน`} />
            <Figure label="ไม่สแกนออก" value={`${cur.noOut} ครั้ง`} caption={`กลับก่อนเวลา ${cur.early} ครั้ง`} />
          </FigureBand>
        </InsightPanel>
        <div className="grid grid-cols-2 items-start gap-[18px] nav-drawer:grid-cols-1">
          <InsightPanel title="การลารายคน" side={MONTH_LABELS[month]}>
            <InsightTable cols={[['พนักงาน'], ['ป่วย', true], ['กิจ', true], ['พักร้อน', true], ['รวม (วัน)', true], ['สัดส่วน']]}>
              {monthPeople.filter((p) => p.leaveDays > 0).sort((a, b) => b.leaveDays - a.leaveDays).map((p) => (
                <tr key={p.employeeId}>
                  <Td><Name p={p} /><Small>{p.code}</Small></Td>
                  <Td right>{days(p.byType.SICK || 0)}</Td><Td right>{days(p.byType.PERSONAL || 0)}</Td><Td right>{days(p.byType.VACATION || 0)}</Td>
                  <Td right><b>{days(p.leaveDays)}</b></Td>
                  <Td><ProgressBar part={p.leaveDays} whole={leaveTop} label={`${p.nick}: ${days(p.leaveDays)} วัน`} /></Td>
                </tr>
              ))}
              {cur.leaveDays === 0 ? <tr><Td colSpan={6} className="text-text-muted">ไม่มีการลาในเดือนนี้</Td></tr> : null}
            </InsightTable>
          </InsightPanel>
          <InsightPanel title="เวลาเข้างานรายคน" side={MONTH_LABELS[month]} foot="สาย = เข้างานหลังเวลาผ่อนผัน 15 นาทีของตารางงาน · เวลาเฉลี่ยนับเฉพาะวันที่สแกนเข้าก่อนเที่ยง · พนักงานที่ได้รับยกเว้น (เช่น พนักงานขายนอกสถานที่) ไม่นับสายและไม่นับการสแกนออก">
            <InsightTable testId="checkin-table" cols={[['พนักงาน'], ['วันที่สแกน', true], ['เข้างานเฉลี่ย', true], ['สาย (ครั้ง)', true], ['นาทีรวม', true]]}>
              {monthPeople.filter((p) => p.scanDays > 0).sort((a, b) => b.late - a.late || a.nick.localeCompare(b.nick, 'th')).map((p) => (
                <tr key={p.employeeId}>
                  <Td><Name p={p} /><Small>{p.code}</Small></Td>
                  <Td right>{p.scanDays}</Td><Td right>{clock(p.avgIn)}</Td>
                  <Td right>{p.late ? <StatusBadge tone={p.late / p.scanDays >= 0.3 ? 'danger' : 'warning'}>{p.late}</StatusBadge> : '0'}</Td>
                  <Td right>{p.lateMin || '—'}</Td>
                </tr>
              ))}
              {exemptPeople.map((p) => (
                <tr key={p.employeeId}>
                  <Td><Name p={p} /><Small>{p.code}</Small></Td>
                  <Td colSpan={4} className="text-right text-text-muted">{EXEMPT_NOTE}</Td>
                </tr>
              ))}
              {cur.scanDays === 0 && !exemptPeople.length ? <tr><Td colSpan={5} className="text-text-muted">ไม่มีข้อมูลสแกนในเดือนนี้</Td></tr> : null}
            </InsightTable>
          </InsightPanel>
        </div>
        {typeRows.length ? <InsightPanel title="วันลาตามประเภท" side={MONTH_LABELS[month]}><Pad><Bars rows={typeRows} /></Pad></InsightPanel> : null}
        <Findings rows={buildFindings(yearPeople, year, quota)} year={data.year} />
        {teams.length ? (
          <InsightPanel title="เทียบตามสายงาน" side={`ตั้งแต่ต้นปี ${yearBE}`} foot="สายงาน = ผู้ใต้บังคับบัญชาทุกระดับตามช่อง “รายงานต่อ” ในทะเบียนพนักงาน">
            <InsightTable cols={[['หัวหน้า / ทีม'], ['จำนวนคน', true], ['วันลาต่อคน', true], ['ลาป่วยต่อคน', true], ['มาสาย', true], ['% วันที่สาย', true]]}>
              {teams.map((t) => (
                <tr key={t.id}>
                  <Td><b>{t.label}</b><Small>{t.heads.join(' + ')}</Small></Td><Td right>{t.n}</Td>
                  <Td right>{t.n ? days(t.leaveDays / t.n) : '—'}</Td><Td right>{t.n ? days((t.byType.SICK || 0) / t.n) : '—'}</Td>
                  <Td right>{t.late}</Td><Td right>{pctOf(t.late, t.scanDays)}</Td>
                </tr>
              ))}
            </InsightTable>
          </InsightPanel>
        ) : null}
        <InsightPanel title="สิทธิ์ลาที่ใช้ไป" side={`ปี ${yearBE}`} foot="ลาพักร้อนแสดงเฉพาะวันที่ใช้ เพราะสิทธิ์แต่ละคนรวมยอดยกมาไม่เท่ากัน">
          <InsightTable testId="quota-table" cols={[['พนักงาน'], [withQuota('ลาป่วย', 'SICK'), true], [withQuota('ลากิจ', 'PERSONAL'), true], ['ลาพักร้อน', true], ['ไม่รับค่าจ้าง', true], ['มาสายทั้งปี', true]]}>
            {[...yearPeople].sort((a, b) => b.leaveDays - a.leaveDays).map((p) => (
              <tr key={p.employeeId}>
                <Td><Name p={p} /><Small>{p.code}</Small></Td>
                {['SICK', 'PERSONAL'].map((t) => (
                  <Td key={t} right>{quota[t] != null && (p.quotaUsed[t] || 0) > quota[t] ? <StatusBadge tone="danger">{days(p.quotaUsed[t])}</StatusBadge> : days(p.quotaUsed[t] || 0)}</Td>
                ))}
                <Td right>{days(p.quotaUsed.VACATION || 0)}</Td><Td right>{days(p.unpaid)}</Td><Td right>{p.timeExempt ? '—' : p.late}</Td>
              </tr>
            ))}
          </InsightTable>
        </InsightPanel>
        </>)}
      </div>
    </PageStack>
  );
}

/** วิเคราะห์การลาและเวลาเข้างาน: ceo/hr see the whole company or any team, a team head only their team (the server decides). */
const TITLE = 'วิเคราะห์การลาและเวลาเข้างาน';
const Shell = ({ children }) => <PageStack><PageHeader title={TITLE} className="mobile:hidden" />{children}</PageStack>;

export function PeopleInsightsPage() {
  const [scope, setScope] = useState(undefined);
  const [year, setYear] = useState(undefined);
  // The last successful response and the selection it answers: a failed switch keeps showing it instead of replacing the report with an error.
  const [lastGood, setLastGood] = useState(null);
  const [loadFailed, setLoadFailed] = useState(false);
  // True from the user's own scope/year pick until a fetch lands: only then may fresh data clear the alert, never the automatic snap-back's.
  const userPicked = useRef(false);
  const query = useQuery({
    queryKey: queryKeys.peopleInsights(scope, year),
    queryFn: () => api.peopleInsights.get({ ...(scope ? { scope } : {}), ...(year ? { year } : {}) }),
    placeholderData: keepPreviousData,
    retry: (count, error) => error?.status !== 403 && count < 1,
  });
  const fresh = query.isPlaceholderData ? undefined : query.data;

  useEffect(() => {
    if (!fresh) return;
    setLastGood({ scope, year, data: fresh });
    if (userPicked.current) {
      userPicked.current = false;
      setLoadFailed(false);
    }
  }, [fresh, scope, year]);

  useEffect(() => {
    if (!query.isError || query.error?.status === 403) return;
    setLoadFailed(true);
    userPicked.current = false;
    // Never when the failed selection is the good one, so a failing refetch cannot loop.
    if (lastGood && (lastGood.scope !== scope || lastGood.year !== year)) {
      setScope(lastGood.scope);
      setYear(lastGood.year);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per failure
  }, [query.errorUpdatedAt]);

  if (query.error?.status === 403) {
    return (
      <Shell>
        <section data-testid="people-insights-no-access" className="rounded-md border border-border bg-surface p-5 text-sm text-text-muted">คุณไม่มีสิทธิ์ดูหน้านี้</section>
      </Shell>
    );
  }
  const shown = query.data ?? lastGood?.data;
  if (!shown && query.isError) {
    return (
      <Shell>
        <p role="alert" className="m-0 text-sm text-danger">{LOAD_FAILED}</p>
      </Shell>
    );
  }
  if (!shown) {
    return (
      <Shell>
        <div data-testid="people-insights-loading" className="grid gap-[18px]"><Skeleton height={200} /><Skeleton height={120} /><Skeleton height={240} /></div>
      </Shell>
    );
  }
  // Re-picking what is already shown is not a new selection: no fetch, so nothing may clear the alert.
  const pickScope = (s) => { if (s === (scope ?? shown.scope.id)) return; userPicked.current = true; setScope(s); };
  const pickYear = (y) => { if (y === (year ?? shown.year)) return; userPicked.current = true; setYear(y); };
  return <Report data={shown} scope={scope} onScope={pickScope} onYear={pickYear} busy={query.isPlaceholderData} failed={loadFailed} />;
}
