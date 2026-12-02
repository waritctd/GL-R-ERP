import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, buttonVariants } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { PHONE_BTN, PhoneCallout, PhoneCard, PhoneKv, PhonePill, PhoneRow, PhoneSection, PhoneStack } from '../../components/common/phone.jsx';
import { PhoneActionBar } from '../../components/layout/PhoneShell.jsx';
import { cn } from '../../utils/cn.js';
import { formatThaiDate as formatShortDate } from '../../utils/format.js';
import { todayIso } from './dateHelpers.js';
import { scopeTypeLabel } from './scopeTypes.js';

// Phone (≤720px) of the attendance calendar tabs: boards H26 (schedules), H27 (holidays), H29 (assignments).
// The tabs own the queries and mutations; these only draw.

const FIELD = 'min-h-12 w-full rounded-md border-[1.5px] border-solid border-border-input bg-surface px-3.5 text-base text-text';
const Empty = ({ children }) => <div className="px-4 py-3.5 text-sm text-text-muted">{children}</div>;
const Fail = ({ message, onRetry }) => (
  <div className="grid gap-2 px-4 py-3.5 text-sm text-danger">{message}<Button type="button" variant="secondary" onClick={onRetry}>ลองใหม่</Button></div>
);

const WEEKDAY_LABELS = ['', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส', 'อา'];
const workdays = (days) => (Array.isArray(days) && days.length ? [...days].sort((a, b) => a - b).map((day) => WEEKDAY_LABELS[day] ?? day).join(' ') : '-');
const time = (value) => (value ? String(value).slice(0, 5) : '-');

export function SchedulesPhone({ schedules, loading, error, onRetry }) {
  return (
    <PhoneStack>
      <PhoneCallout icon="info">
        <b>สร้างตารางเวลาทำงานใหม่ยังไม่รองรับในหน้านี้</b><br />
        เพิ่มหรือแก้ไขตารางเวลาทำงานต้องทำผ่านฝั่งพัฒนาระบบ หน้านี้ใช้ดูตารางที่มีอยู่ และมอบหมายให้พนักงาน/แผนก/ฝ่ายในแท็บ “การมอบหมาย”
      </PhoneCallout>
      <PhoneSection title="ตารางเวลาทำงาน" meta={`อ่านอย่างเดียว · ${schedules.length} ตาราง`}>
        <PhoneCard>
          {loading ? <Empty>กำลังโหลด…</Empty> : null}
          {error ? <Fail message="โหลดตารางเวลาทำงานไม่สำเร็จ" onRetry={onRetry} /> : null}
          {!loading && !error && !schedules.length ? <Empty>ยังไม่มีตารางเวลาทำงานในระบบ</Empty> : null}
          {schedules.map((row) => (
            <div key={row.workScheduleId} className="grid gap-1.5 border-0 border-t border-solid border-border-subtle px-4 py-3 first:border-t-0">
              <div className="flex items-baseline gap-2"><b className="flex-1 text-lg">{row.nameTh}</b><span className="font-mono text-phone-sm text-text-muted">{row.code}</span></div>
              <PhoneKv label="เวลาเข้า–ออก">{time(row.workStart)}–{time(row.workEnd)}</PhoneKv>
              <PhoneKv label="ผ่อนผัน (นาที)">{row.graceMinutes}</PhoneKv>
              <PhoneKv label="วันทำงาน">{workdays(row.workdays)}</PhoneKv>
              <div className="flex justify-between gap-3 text-phone-md">
                <span className="text-text-muted">ต้องสแกนออก</span>
                {row.requiresCheckOut ? <PhonePill tone="ok">ต้อง</PhonePill> : <PhonePill tone="info">ไม่ต้อง (ฝ่ายขาย)</PhonePill>}
              </div>
              {!row.requiresCheckOut ? <p className="m-0 text-sm text-text-muted">เฉพาะตารางนี้ อนุญาตให้ทาบบัตรเข้างานอย่างเดียวได้</p> : null}
            </div>
          ))}
        </PhoneCard>
      </PhoneSection>
      <Link to="?tab=assignments" replace className={cn(buttonVariants({ variant: 'secondary' }), PHONE_BTN, 'no-underline')}>ไปมอบหมายตารางให้พนักงาน</Link>
    </PhoneStack>
  );
}

export function HolidaysPhone({
  year, years, onYear, onFetch, fetching, fetchBlocked, cooldown, fetchResult, rows, loading, error, onRetry, onCreate, onEdit,
}) {
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const shown = rows.filter((row) => !query || row.nameTh.toLowerCase().includes(query));
  return (
    <PhoneStack>
      <PhoneSection title="ปี พ.ศ.">
        <label className="grid gap-1.5 text-sm font-bold text-text-secondary">
          ปี
          <select id="holiday-year" value={year} onChange={(event) => onYear(Number(event.target.value))} className={FIELD}>
            {years.map((option) => <option key={option} value={option}>{option + 543}</option>)}
          </select>
        </label>
        <Button type="button" variant="secondary" className={PHONE_BTN} onClick={onFetch} disabled={fetching || fetchBlocked}>
          <Icon name="refresh" size={18} />
          {fetching ? 'กำลังดึงข้อมูล...' : 'ดึงข้อมูลวันหยุดจาก ธปท.'}
        </Button>
        <p className="m-0 px-1 text-sm text-text-muted">หลังดึงข้อมูลแล้วต้องรอสักครู่ก่อนดึงซ้ำ ระบบจะแสดงผลนำเข้าเป็นรายปี</p>
      </PhoneSection>
      {cooldown}
      {fetchResult ? (
        <PhoneSection title="ผลการดึงข้อมูลจาก ธปท.">
          <PhoneCallout tone={fetchResult.anySuccess ? 'ok' : 'warn'} icon={fetchResult.anySuccess ? 'check' : 'triangleAlert'}>
            {fetchResult.rows.length === 0 ? 'ไม่มีผลลัพธ์จากการดึงข้อมูล (ไม่มีปีใดถูกเรียกเลย) — ตรวจสอบการตั้งค่า BOT_HOLIDAY_API_TOKEN' : fetchResult.rows.map((row) => (
              <span key={row.year} className="block">
                ปี {row.year + 543}: {row.ok ? `นำเข้า ${row.holidayCount} วันหยุด` : 'ไม่มีวันหยุดใหม่ (ยังไม่ได้ตั้งค่า BOT token หรือ ธปท. ยังไม่ประกาศปีนี้)'}
              </span>
            ))}
          </PhoneCallout>
        </PhoneSection>
      ) : null}
      <PhoneSection title={`วันหยุดปี ${year + 543}`} meta={`${shown.length} รายการ`}>
        <label className="relative block">
          <Icon name="search" size={18} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-icon-muted" />
          <input type="search" aria-label="ค้นหาชื่อวันหยุด" placeholder="ค้นหาชื่อวันหยุด..." value={search} onChange={(event) => setSearch(event.target.value)} className={cn(FIELD, 'pl-10')} />
        </label>
        <PhoneCard>
          {loading ? <Empty>กำลังโหลด…</Empty> : null}
          {error ? <Fail message="โหลดวันหยุดไม่สำเร็จ" onRetry={onRetry} /> : null}
          {!loading && !error && !shown.length ? <Empty>{rows.length ? 'ไม่พบวันหยุดที่ค้นหา' : `ยังไม่มีข้อมูลวันหยุดของปี ${year + 543}`}</Empty> : null}
          {shown.map((row) => (
            <PhoneRow
              key={row.holidayDate}
              onClick={() => onEdit(row)}
              title={row.nameTh}
              aria-label={`การดำเนินการสำหรับวันหยุด ${formatShortDate(row.holidayDate)}`}
              lines={[formatShortDate(row.holidayDate)]}
              trailing={(
                <>
                  <PhonePill tone={row.source === 'BANK' ? 'info' : 'neutral'}>{row.source === 'BANK' ? 'ธปท. (BANK)' : 'บริษัท (COMPANY)'}</PhonePill>
                  <Icon name="moreHorizontal" size={20} className="flex-none text-icon-muted" />
                </>
              )}
            />
          ))}
        </PhoneCard>
        <p className="m-0 px-1 text-sm text-text-muted">ปุ่ม ⋯ ของแต่ละวัน: แก้ไข หรือ ลบวันหยุด (ลบแล้วมีผลต่อการนับวันทำงานและการลา ระบบจะถามยืนยันก่อน)</p>
      </PhoneSection>
      <PhoneActionBar>
        <Button type="button" className={PHONE_BTN} onClick={onCreate}><Icon name="plus" size={18} />เพิ่มวันหยุด</Button>
      </PhoneActionBar>
    </PhoneStack>
  );
}

export function AssignmentsPhone({ rows, loading, error, onRetry, autoClosed, onAck, onCreate, onEnd }) {
  const today = todayIso();
  return (
    <PhoneStack>
      <PhoneCallout icon="info">
        <b>ลำดับความสำคัญเมื่อขอบเขตซ้อนกัน</b><br />
        พนักงานรายคน &gt; แผนก &gt; ฝ่าย เมื่อพนักงานเข้าเงื่อนไขได้หลายรายการ (เช่น ทั้งรายคนและทั้งแผนก) ระบบจะใช้รายการที่แคบที่สุดเสมอ
      </PhoneCallout>
      {autoClosed ? (
        <>
          <PhoneCallout tone="ok" icon="check">
            <b>ปิดการมอบหมายเดิม {autoClosed.count} รายการโดยอัตโนมัติ</b><br />
            รหัสรายการที่ถูกปิด: {autoClosed.ids.join(', ')} · ระบบปิดรายการเดิมที่ยังมีผลอยู่สำหรับขอบเขตเดียวกัน
          </PhoneCallout>
          <Button type="button" variant="secondary" className={PHONE_BTN} onClick={onAck}>รับทราบ</Button>
        </>
      ) : null}
      <PhoneSection title="การมอบหมาย" meta={`${rows.length} รายการ`}>
        <PhoneCard>
          {loading ? <Empty>กำลังโหลด…</Empty> : null}
          {error ? <Fail message="โหลดการมอบหมายไม่สำเร็จ" onRetry={onRetry} /> : null}
          {!loading && !error && !rows.length ? <Empty>ยังไม่มีการมอบหมายตารางเวลาทำงาน</Empty> : null}
          {rows.map((row) => {
            const ended = row.effectiveTo && row.effectiveTo < today;
            return (
              <div key={row.assignmentId} className="grid gap-1.5 border-0 border-t border-solid border-border-subtle px-4 py-3 first:border-t-0">
                <div className="flex items-start gap-2">
                  <span className="flex min-w-0 flex-1 flex-col"><b className="text-lg">{scopeTypeLabel(row.scopeType)}</b><small className="text-sm text-text-muted">รหัส {row.scopeId}</small></span>
                  <PhonePill tone={ended ? 'neutral' : 'ok'}>{ended ? 'สิ้นสุดแล้ว' : 'ยังมีผล'}</PhonePill>
                </div>
                <PhoneKv label="ตารางเวลาทำงาน">{row.scheduleCode}</PhoneKv>
                <PhoneKv label="เริ่มมีผล">{formatShortDate(row.effectiveFrom)}</PhoneKv>
                <PhoneKv label="สิ้นสุด">{row.effectiveTo ? formatShortDate(row.effectiveTo) : '— (ยังมีผล)'}</PhoneKv>
                {!ended ? (
                  <Button type="button" variant="danger" size="sm" className="min-h-11 !text-danger-dark" onClick={() => onEnd(row)} aria-label={`สิ้นสุดการมอบหมายรหัส ${row.assignmentId}`}>สิ้นสุดการมอบหมาย</Button>
                ) : null}
              </div>
            );
          })}
        </PhoneCard>
        <p className="m-0 px-1 text-sm text-text-muted">สิ้นสุดการมอบหมาย: ระบบจะถามวันที่มีผลสิ้นสุด (รวมวันนี้) ก่อนยืนยัน</p>
      </PhoneSection>
      <PhoneActionBar>
        <Button type="button" className={PHONE_BTN} onClick={onCreate}><Icon name="plus" size={18} />มอบหมายตารางเวลาทำงาน</Button>
      </PhoneActionBar>
    </PhoneStack>
  );
}
