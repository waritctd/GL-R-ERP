import { useState } from 'react';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { PHONE_BTN, PHONE_PAD, PhoneCallout, PhoneCard, PhoneKv, PhonePill, PhoneRow, PhoneSection, PhoneStack } from '../../components/common/phone.jsx';
import { PhoneActionBar, PhoneHeader } from '../../components/layout/PhoneShell.jsx';
import { cn } from '../../utils/cn.js';
import { CONSENT_APPLICABLE_DEDUCTION_KINDS, formatMoney, formatThaiDate, payrollDeductionKindLabel } from '../../utils/format.js';

// Phone (≤720px) of the deduction registers: boards H23 (consents) and H25 (shortfalls). The pages own the queries.

const FIELD = 'min-h-12 w-full rounded-md border-[1.5px] border-solid border-border-input bg-surface px-3.5 text-base text-text';
const BACK = { to: '/payroll', label: 'เงินเดือน' };

function SearchBox({ value, onChange }) {
  return (
    <label className="relative block">
      <Icon name="search" size={18} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-icon-muted" />
      <input type="search" aria-label="ค้นหาชื่อหรือรหัสพนักงาน" placeholder="ค้นหาชื่อหรือรหัสพนักงาน..." value={value} onChange={(event) => onChange(event.target.value)} className={cn(FIELD, 'pl-10')} />
    </label>
  );
}

const matches = (row, query) => !query || `${row.employeeName} ${row.employeeCode}`.toLowerCase().includes(query.trim().toLowerCase());
const Code = ({ children }) => <span className="font-mono text-phone-sm">{children}</span>;

export function ConsentsPhone({ rows, loading, error, onRetry, canManage, kind, onKind, onCreate, onEdit }) {
  const [search, setSearch] = useState('');
  const shown = rows.filter((row) => matches(row, search));
  return (
    <PhoneStack>
      <PhoneHeader title="หนังสือยินยอมหักเงิน" back={BACK} />
      <PhoneCallout icon="info">
        <span className="grid gap-2 text-sm">
          <p className="m-0"><b>ทะเบียนนี้บันทึกว่าฝ่ายบุคคลมีหนังสือยินยอมของพนักงานเก็บไว้ในแฟ้มหรือไม่</b> สำหรับการหักเงิน 4 ประเภทที่ต้องขอความยินยอมเป็นหนังสือตาม พ.ร.บ. คุ้มครองแรงงาน ม.76</p>
          <p className="m-0"><b>ไม่ใช่เงื่อนไขในการหักเงิน</b> ระบบเงินเดือนไม่ได้อ่านข้อมูลในหน้านี้ การเพิ่มหรือแก้ไขที่นี่ไม่เปลี่ยนสลิปเงินเดือนของใคร</p>
          <p className="m-0">คำว่า “ยังไม่มีหนังสือยินยอม” ไม่ได้ระงับการหักเงินรายการใด และไม่ได้แจ้งเตือนไปยังการประมวลผลเงินเดือน</p>
          <p className="m-0">ภาษีหัก ณ ที่จ่าย ประกันสังคม และ กยศ. ไม่อยู่ในทะเบียนนี้ ส่วนการอายัดตามหมายบังคับคดีเป็นคำสั่งศาล ความยินยอมไม่เกี่ยวข้อง</p>
        </span>
      </PhoneCallout>
      <PhoneSection title="ค้นหาและกรอง">
        <label className="grid gap-1.5 text-sm font-bold text-text-secondary">
          ประเภทการหัก
          <select value={kind} onChange={(event) => onKind(event.target.value)} className={FIELD}>
            <option value="">ทั้งหมด</option>
            {CONSENT_APPLICABLE_DEDUCTION_KINDS.map((value) => <option key={value} value={value}>{payrollDeductionKindLabel(value)}</option>)}
          </select>
        </label>
        <SearchBox value={search} onChange={setSearch} />
      </PhoneSection>
      <PhoneSection title="รายการ" meta={`${shown.length} รายการ`}>
        <PhoneCard>
          {loading ? <div className="px-4 py-3.5 text-sm text-text-muted">กำลังโหลด…</div> : null}
          {error ? (
            <div className="grid gap-2 px-4 py-3.5 text-sm text-danger">โหลดทะเบียนหนังสือยินยอมไม่สำเร็จ<Button type="button" variant="secondary" onClick={onRetry}>ลองใหม่</Button></div>
          ) : null}
          {!loading && !error && !shown.length ? <div className="px-4 py-3.5 text-sm text-text-muted">{rows.length || kind ? 'ไม่มีรายการตามเงื่อนไขที่เลือก' : 'ยังไม่มีรายการในทะเบียน ทะเบียนที่ว่างอยู่ไม่มีผลต่อการหักเงิน'}</div> : null}
          {shown.map((row) => (
            <PhoneRow
              key={row.id}
              align="start"
              onClick={canManage ? () => onEdit(row) : undefined}
              chevron={canManage}
              title={row.employeeName}
              aria-label={canManage ? `แก้ไขบันทึกหนังสือยินยอมของ ${row.employeeName} (${payrollDeductionKindLabel(row.deductionKind)})` : undefined}
              lines={[
                <span key="k"><Code>{row.employeeCode}</Code> · {payrollDeductionKindLabel(row.deductionKind)}</span>,
                <span key="p" className="my-1 flex flex-wrap gap-1.5"><PhonePill tone={row.consentOnFile ? 'ok' : 'warn'}>{row.consentOnFile ? 'มีหนังสือยินยอม' : 'ยังไม่มีหนังสือยินยอม'}</PhonePill></span>,
                <span key="d">เลขที่เอกสาร {row.consentDocumentReference ? <Code>{row.consentDocumentReference}</Code> : '-'}</span>,
                `วันที่ในหนังสือ ${row.consentDate ? formatThaiDate(row.consentDate) : '-'} · บันทึกล่าสุด ${formatThaiDate(row.updatedAt)}`,
                row.notes ? `หมายเหตุ: ${row.notes}` : null,
              ]}
            />
          ))}
        </PhoneCard>
        {canManage ? <p className="m-0 px-1 text-sm text-text-muted">แตะรายการเพื่อแก้ไขบันทึก (ฝ่ายบุคคลเท่านั้น)</p> : null}
      </PhoneSection>
      {canManage ? (
        <PhoneActionBar>
          <Button type="button" className={PHONE_BTN} onClick={onCreate}><Icon name="plus" size={18} />บันทึกหนังสือยินยอม</Button>
        </PhoneActionBar>
      ) : null}
    </PhoneStack>
  );
}

export function ShortfallsPhone({ rows, loading, error, onRetry, totals, monthLabel }) {
  const [search, setSearch] = useState('');
  const shown = rows.filter((row) => matches(row, search));
  return (
    <PhoneStack>
      <PhoneHeader title="ยอดค้างหักตามหมายฯ" back={BACK} />
      <PhoneCallout tone="warn" icon="info">
        <span className="grid gap-2 text-sm">
          <p className="m-0"><b>รายการนี้คือรอบที่ระบบหักเงินตามหมายบังคับคดีได้ไม่ครบ</b> เพราะติดเพดานการอายัดตาม ป.วิ.พ. ม.302 ส่วนต่างที่หักไม่ได้จึงยังไม่ได้นำส่งเจ้าหนี้</p>
          <p className="m-0">ฝ่ายบุคคลต้องพิจารณายกยอดไปหักในงวดถัดไป หรือแจ้งเจ้าพนักงานบังคับคดีให้ทราบ</p>
          <p className="m-0">ระบบบันทึกรายการเหล่านี้อัตโนมัติทุกครั้งที่ประมวลผลเงินเดือน หากตัวเลขไม่ถูกต้อง ต้องแก้ที่ข้อมูลตั้งต้นแล้วประมวลผลเดือนนั้นใหม่</p>
        </span>
      </PhoneCallout>
      <PhoneSection title="สรุป">
        <PhoneCard className={PHONE_PAD}>
          <PhoneKv label="รายการค้างหัก">{totals.rows} รายการ</PhoneKv>
          <PhoneKv label="พนักงานที่เกี่ยวข้อง">{totals.employees} คน</PhoneKv>
          <PhoneKv label="รวมส่วนต่างที่แสดง"><span className="text-danger-dark">{formatMoney(totals.shortfall)}</span></PhoneKv>
        </PhoneCard>
      </PhoneSection>
      <PhoneSection title="รายการ" meta={`${shown.length} รายการ`}>
        <PhoneCard>
          <div className="px-3 py-2.5"><SearchBox value={search} onChange={setSearch} /></div>
          {loading ? <div className="px-4 py-3.5 text-sm text-text-muted">กำลังโหลด…</div> : null}
          {error ? <div className="grid gap-2 px-4 py-3.5 text-sm text-danger">โหลดรายการยอดค้างหักไม่สำเร็จ<Button type="button" variant="secondary" onClick={onRetry}>ลองใหม่</Button></div> : null}
          {!loading && !error && !shown.length ? <div className="px-4 py-3.5 text-sm text-text-muted">ไม่มียอดค้างหัก ทุกรอบที่ผ่านมา ระบบหักเงินตามหมายบังคับคดีได้ครบ</div> : null}
          {shown.map((row) => (
            <div key={row.id} className="grid gap-1.5 border-0 border-t border-solid border-border-subtle px-4 py-3 first:border-t-0">
              <div className="flex items-start gap-2">
                <span className="flex min-w-0 flex-1 flex-col">
                  <b className="text-lg">{row.employeeName}</b>
                  <small className="text-sm text-text-muted"><Code>{row.employeeCode}</Code> · เดือนจ่าย {monthLabel(row.payrollMonth)}</small>
                  <small className="text-sm text-text-muted">{payrollDeductionKindLabel(row.deductionKind)}</small>
                </span>
                <PhonePill tone="bad">ค้าง {formatMoney(row.shortfallAmount)}</PhonePill>
              </div>
              <PhoneKv label="ขอหักงวดนี้">{formatMoney(row.requestedAmount)}</PhoneKv>
              <PhoneKv label="หักได้จริง">{formatMoney(row.actualAmount)}</PhoneKv>
              <p className="m-0 text-sm text-text-muted">
                <b>เหตุผลที่หักไม่ครบ:</b> {row.shortfallReason || '-'}{row.payrollPeriodId ? ` · รอบเงินเดือน #${row.payrollPeriodId}` : ''} · บันทึกล่าสุด {formatThaiDate(row.updatedAt)}
              </p>
            </div>
          ))}
        </PhoneCard>
      </PhoneSection>
    </PhoneStack>
  );
}
