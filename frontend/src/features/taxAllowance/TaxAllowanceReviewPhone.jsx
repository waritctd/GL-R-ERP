import { Button } from '../../components/common/Button.jsx';
import { PHONE_PAD, PILL_TONE, PhoneCard, PhoneChips, PhoneKv, PhonePill, PhoneRow, PhoneSection, PhoneStack } from '../../components/common/phone.jsx';
import { PhoneHeader, PhoneLargeTitle } from '../../components/layout/PhoneShell.jsx';
import { formatMoney, formatShortDate } from '../../utils/format.js';
import { TaxAllowanceEvidenceCount } from './TaxAllowanceEvidenceCount.jsx';
import { declaredAllowanceTotal } from './taxAllowanceSchema.js';

// Phone (≤720px) review list, board H11: pending declarations as cards with อนุมัติ / ปฏิเสธ, every other state as a row.

function appliedText(declaration) {
  if (!declaration?.appliedAt) return null;
  return Number(declaration.appliedEffectiveMonth) === 1 ? 'ทั้งปีภาษี' : `ตั้งแต่เดือน ${declaration.appliedEffectiveMonth}`;
}

function StatusPills({ row, left = false }) {
  return (
    <span className={`flex min-w-0 flex-wrap gap-1.5 [&>span]:min-w-0 [&>span]:flex-initial [&>span]:whitespace-normal ${left ? '' : 'flex-none justify-end'}`}>
      <PhonePill tone={PILL_TONE[row.statusInfo.tone]}>{row.statusInfo.label}</PhonePill>
      {row.hasDisagreement ? <PhonePill tone="bad">ยอดไม่ตรงกัน</PhonePill> : null}
    </span>
  );
}

function PendingCard({ row, canReview, actionsFor, expanded, onToggle, breakdown }) {
  const { declaration } = row;
  const items = actionsFor(row);
  const approve = items.find((item) => item.key === 'approve');
  const reject = items.find((item) => item.key === 'reject');
  const applied = appliedText(declaration);
  return (
    <PhoneCard className={PHONE_PAD}>
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 flex-col"><b className="text-lg">{row.employeeName}</b><small className="text-sm text-text-muted">{row.employeeCode}</small></span>
        <StatusPills row={row} />
      </div>
      <PhoneKv label="ค่าลดหย่อนที่ประกาศ">{declaration ? formatMoney(declaredAllowanceTotal(declaration)) : '-'}</PhoneKv>
      <PhoneKv label="หลักฐาน">{canReview ? <TaxAllowanceEvidenceCount declarationId={declaration?.declarationId ?? null} /> : '-'}</PhoneKv>
      {applied ? <PhoneKv label="ใช้กับเงินเดือน">{applied}</PhoneKv> : null}
      {declaration?.expiresOn ? <PhoneKv label="หมดอายุ">{formatShortDate(declaration.expiresOn)}</PhoneKv> : null}
      <Button type="button" variant="text" className="justify-self-start text-md" aria-expanded={expanded} aria-label={`ดูรายละเอียดค่าลดหย่อนของ ${row.employeeName} เทียบเพดาน`} onClick={onToggle}>
        ดูรายละเอียดค่าลดหย่อนเทียบเพดาน
      </Button>
      {expanded ? breakdown(row) : null}
      {reject || approve ? (
        <div className="flex gap-2">
          {reject ? <Button type="button" variant="danger" className="flex-1" aria-label={`ปฏิเสธแบบแจ้งของ ${row.employeeName}`} onClick={reject.onSelect}>ปฏิเสธ</Button> : null}
          {approve ? <Button type="button" variant="success" className="flex-1" aria-label={`อนุมัติแบบแจ้งของ ${row.employeeName}`} onClick={approve.onSelect}>อนุมัติ</Button> : null}
        </div>
      ) : null}
    </PhoneCard>
  );
}

function lineFor(row) {
  const { declaration } = row;
  if (!declaration) return null;
  const parts = [formatMoney(declaredAllowanceTotal(declaration))];
  if (row.statusInfo.key === 'EXPIRED' && declaration.expiresOn) parts.push(`หมดอายุ ${formatShortDate(declaration.expiresOn)}`);
  else if (appliedText(declaration)) parts.push(appliedText(declaration));
  else parts.push('ยังไม่ได้ใช้กับเงินเดือน');
  return parts.join(' · ');
}

export function TaxAllowanceReviewPhone({
  rows, allCount, chips, statusFilter, onStatus, pendingCount, taxYear, yearOptions, onYear, search, onSearch, loading, canReview, actionsFor,
  expandedEmployeeId, onToggle, breakdown,
}) {
  const query = search.trim().toLowerCase();
  const visible = query ? rows.filter((row) => `${row.employeeName} ${row.employeeCode}`.toLowerCase().includes(query)) : rows;
  const pending = visible.filter((row) => row.statusInfo.key === 'PENDING');
  const others = visible.filter((row) => row.statusInfo.key !== 'PENDING');
  const chipItems = chips.map((chip) => ({ id: chip.key, label: chip.key === 'PENDING' && pendingCount > 0 ? `${chip.label} ${pendingCount}` : chip.label }));
  return (
    <PhoneStack>
      <PhoneHeader title="ตรวจสอบ ล.ย.01" back={{ to: '/', label: 'หน้าหลัก' }} />
      <PhoneLargeTitle subtitle="ใครมีค่าลดหย่อนอะไรบ้าง — ต่อการยื่นแบบ ล.ย.01 ของพนักงานทุกคน" />
      <div className="grid gap-1.5">
        <label htmlFor="tax-allowance-year" className="text-sm font-bold text-text">ปีภาษี</label>
        <select id="tax-allowance-year" value={taxYear} onChange={(event) => onYear(Number(event.target.value))}>
          {yearOptions.map((year) => <option key={year} value={year}>{year + 543}</option>)}
        </select>
      </div>
      <input type="search" value={search} onChange={(event) => onSearch(event.target.value)} placeholder="ค้นหาพนักงาน…" aria-label="ค้นหาพนักงาน" />
      <PhoneChips label="กรองตามสถานะ" items={chipItems} value={statusFilter} onChange={onStatus} />
      {loading ? <PhoneCard><PhoneRow title="กำลังโหลด…" /></PhoneCard> : null}
      {!loading && visible.length === 0 ? (
        <PhoneCard><PhoneRow title={statusFilter && allCount > 0 ? 'ไม่พบพนักงานที่ตรงกับตัวกรองนี้' : 'ไม่มีข้อมูลพนักงานในปีนี้'} /></PhoneCard>
      ) : null}
      {pending.length > 0 ? (
        <PhoneSection title="รอตรวจ" meta={`${pending.length} รายการ`}>
          {pending.map((row) => (
            <PendingCard key={row.employeeId} row={row} canReview={canReview} actionsFor={actionsFor} expanded={expandedEmployeeId === row.employeeId} onToggle={() => onToggle(row.employeeId)} breakdown={breakdown} />
          ))}
          {canReview ? <p className="m-0 px-1 text-sm text-text-muted">อนุมัติมีผลกับการหักภาษี ณ ที่จ่ายตลอดปีภาษี ปฏิเสธต้องระบุเหตุผล</p> : null}
        </PhoneSection>
      ) : null}
      {others.length > 0 ? (
        <PhoneSection title="สถานะอื่น">
          <PhoneCard>
            {others.map((row) => {
              const items = canReview ? actionsFor(row) : [];
              return (
                <div key={row.employeeId} className="border-0 border-t border-solid border-border-subtle first:border-t-0">
                  <PhoneRow
                    align="start"
                    className="border-t-0"
                    title={row.employeeName}
                    lines={[
                      lineFor(row),
                      <span key="status" className="mt-0.5 flex"><StatusPills row={row} left /></span>,
                      items.length ? (
                        <span key="actions" className="mt-1 flex flex-wrap gap-x-4">
                          {items.map((item) => (
                            <Button key={item.key} type="button" variant="text" className="text-md" onClick={item.onSelect}>{item.label}</Button>
                          ))}
                        </span>
                      ) : null,
                    ]}
                  />
                </div>
              );
            })}
          </PhoneCard>
        </PhoneSection>
      ) : null}
    </PhoneStack>
  );
}
