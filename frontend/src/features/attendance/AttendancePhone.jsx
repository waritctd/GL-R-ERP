import { Button } from '../../components/common/Button.jsx';
import { FileUploadField } from '../../components/common/FileUploadField.jsx';
import { FilterField } from '../../components/common/Layout.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { SafeForm } from '../../components/common/SafeForm.jsx';
import { ThaiDateInput } from '../../components/common/ThaiDateInput.jsx';
import { PHONE_BTN, PHONE_PAD, PILL_TONE, PhoneCallout, PhoneCard, PhoneKv, PhonePill, PhoneRow, PhoneSection, PhoneStack } from '../../components/common/phone.jsx';
import { PhoneActionBar, PhoneHeader, PhoneLargeTitle } from '../../components/layout/PhoneShell.jsx';
import {
  attendanceFlagLabels,
  attendanceSourceLabel,
  attendanceStatusLabel,
  formatBangkokTime,
  formatDuration,
  formatShortDate,
  formatThaiMonthYearLongFromMonthInputValue,
  thaiMonths,
} from '../../utils/format.js';
import { punchRole } from './punchRole.js';

// Phone (≤720px) attendance: M93 (my month) and H13 (hr / manager day view). Same data and actions as the
// desktop table; PunchDetail's rule for labelling scans lives in punchRole.js.

const WEEKDAYS = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];

/** "พฤ. 19 พ.ย." from an ISO date. Parsed from the string, never through the viewer's time zone. */
export function formatPhoneDay(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  if (!match) return '-';
  const weekday = new Date(Date.UTC(+match[1], +match[2] - 1, +match[3])).getUTCDay();
  return `${WEEKDAYS[weekday]} ${Number(match[3])} ${thaiMonths[Number(match[2]) - 1]}`;
}

function hoursMinutes(minutes) {
  if (minutes == null) return '-';
  const safe = Math.max(0, Math.round(minutes));
  return safe >= 60 ? `${Math.floor(safe / 60)} ชม. ${safe % 60} นาที` : `${safe} นาที`;
}

function dayPills(day) {
  const flags = attendanceFlagLabels(day);
  if (flags.length) return flags.map((flag) => ({ key: flag.key, label: flag.label, tone: flag.tone }));
  if (day.status === 'NO_RECORD') return [{ key: 'none', label: 'ไม่มีข้อมูล', tone: 'neutral' }];
  const status = attendanceStatusLabel(day.status);
  return [{ key: day.status, label: status.label, tone: status.tone }];
}

function Pills({ day }) {
  return (
    <span className="flex flex-none flex-col items-end gap-1">
      {dayPills(day).map((pill) => <PhonePill key={pill.key} tone={PILL_TONE[pill.tone]}>{pill.label}</PhonePill>)}
    </span>
  );
}

const T = ({ children }) => <b className="text-sm text-text">{children}</b>;

function selfLines(day) {
  const source = attendanceSourceLabel(day);
  const hasTimes = Boolean(day.check_in || day.check_out);
  if (!hasTimes && !day.punch_count && day.status !== 'WFH') {
    return [day.status === 'NO_RECORD' ? 'ไม่พบข้อมูลเวลา' : 'ไม่มีการสแกน'];
  }
  const missingOut = (day.flags ?? []).includes('MISSING_CHECK_OUT');
  const total = day.total_minutes != null ? `รวม ${formatDuration(day.total_minutes)} ชม.` : 'รวม -';
  return [
    <span key="t">เข้า <T>{formatBangkokTime(day.check_in)}</T> · ออก <T>{formatBangkokTime(day.check_out)}</T>{source ? ` · ${source}` : ''}</span>,
    day.punch_count
      ? `${total}${day.punch_count > 2 ? ` · ${day.punch_count} ครั้ง` : ''}${missingOut ? ' · ยังไม่มีสแกนออก' : ''}`
      : 'ไม่มีรายการสแกน',
  ];
}

function teamLines(day) {
  const source = attendanceSourceLabel(day);
  if (!day.check_in && !day.check_out && !day.punch_count && day.status !== 'WFH') return ['ไม่มีข้อมูล'];
  const duration = day.total_minutes != null ? ` · ${hoursMinutes(day.total_minutes)}` : '';
  return [
    `เข้า ${formatBangkokTime(day.check_in)} · ออก ${formatBangkokTime(day.check_out)}${duration}`,
    `สถานที่: ${source || '-'}${day.punch_count ? ` · ${day.punch_count} ครั้ง` : ''}`,
  ];
}

function ScanList({ day, punches, onToggle }) {
  return (
    <div className="grid gap-1.5 px-4 pb-3">
      {punches ? punches.map((punch, index) => (
        <PhoneKv key={punch.punch_id} label={punchRole(index, punches.length).label || 'สแกน'}>
          {formatBangkokTime(punch.punch_time)}
        </PhoneKv>
      )) : <span className="text-sm text-text-muted">กำลังโหลดรายการสแกน…</span>}
      <Button type="button" variant="text" className="justify-self-start text-md" onClick={onToggle}
        aria-label={`ซ่อนรายการสแกน ${formatShortDate(day.work_date)}`}>
        ซ่อนรายการสแกน
      </Button>
    </div>
  );
}

/** The day rows. Tapping a row with scans opens them in place (the desktop "ดู" button). */
function DayRows({ days, isSelfView, rowKey, expandedKey, punchesByKey, onToggle }) {
  return (
    <PhoneCard>
      {days.map((day) => {
        const key = rowKey(day);
        const open = expandedKey === key;
        const hasScans = Boolean(day.punch_count);
        const subject = isSelfView ? formatShortDate(day.work_date) : `${day.employee_name || 'พนักงาน'} ${formatShortDate(day.work_date)}`;
        return (
          <div key={key} className="border-0 border-t border-solid border-border-subtle first:border-t-0">
            <PhoneRow
              align="start"
              className="border-t-0"
              onClick={hasScans ? () => onToggle(day) : undefined}
              aria-expanded={hasScans ? open : undefined}
              aria-label={hasScans ? `${open ? 'ซ่อน' : 'ดู'}รายการสแกน ${subject}` : undefined}
              title={isSelfView ? formatPhoneDay(day.work_date) : day.employee_name || '-'}
              lines={isSelfView ? selfLines(day) : teamLines(day)}
              trailing={<Pills day={day} />}
            />
            {open ? <ScanList day={day} punches={punchesByKey[key]} onToggle={() => onToggle(day)} /> : null}
          </div>
        );
      })}
    </PhoneCard>
  );
}

function RefreshAction({ onClick, disabled }) {
  return <Button type="button" variant="icon" aria-label="รีเฟรช" onClick={onClick} disabled={disabled} className="border-0"><Icon name="refresh" size={22} /></Button>;
}

/** M93: the signed-in employee's month. */
export function AttendanceSelfPhone({ days, loading, monthValue, onRefresh, rowList, corrections, canRequestCorrection, onRequestCorrection }) {
  return (
    <PhoneStack>
      <PhoneHeader title="เวลาทำงาน" back={{ to: '/', label: 'หน้าหลัก' }} action={<RefreshAction onClick={onRefresh} disabled={loading} />} />
      <PhoneLargeTitle title={formatThaiMonthYearLongFromMonthInputValue(monthValue)} subtitle="เวลาเข้า-ออกงานของคุณในเดือนนี้" />
      <PhoneSection title="รายวัน" meta="ใหม่สุดก่อน">
        {loading ? <PhoneCard><PhoneRow title="กำลังโหลด…" /></PhoneCard>
          : days.length ? rowList
            : <PhoneCard><PhoneRow title="ไม่พบข้อมูลเวลา" lines={['ยังไม่มีการสแกนในเดือนนี้']} /></PhoneCard>}
      </PhoneSection>
      {corrections}
      {canRequestCorrection ? (
        <PhoneActionBar><Button type="button" variant="primary" className={PHONE_BTN} onClick={onRequestCorrection}>ขอแก้ไขเวลา</Button></PhoneActionBar>
      ) : null}
    </PhoneStack>
  );
}

/** H13: hr / manager day view. `unmappedBadges` is the same list the desktop banner shows. */
export function AttendanceTeamPhone(props) {
  const {
    days, loading, onRefresh, rowList, corrections, filters, unmapped, unmappedOpen, onToggleUnmapped, unmappedTotal,
    selectedDate, tools, canMarkPresent, onMarkPresent, markDisabled,
  } = props;
  return (
    <PhoneStack>
      <PhoneHeader title="เวลาทำงาน" back={{ to: '/', label: 'หน้าหลัก' }} action={<RefreshAction onClick={onRefresh} disabled={loading} />} />
      <PhoneLargeTitle subtitle="เวลาเข้า-ออกงานรายวัน" />
      {unmapped.length > 0 ? (
        <PhoneCallout tone="warn" icon="triangleAlert">
          <b>มี {unmappedTotal} รายการสแกนที่ยังไม่ระบุพนักงาน</b>
          <br />จาก {unmapped.length} บัตร เวลาทำงานเหล่านี้จะยังไม่ปรากฏในตาราง
          <br />แก้ไขได้โดยใส่เลขนี้ในช่อง &quot;รหัสบัตรสแกนเวลา&quot; ที่หน้าข้อมูลพนักงาน
          <Button type="button" variant="text" className="mt-1.5 block text-md" aria-expanded={unmappedOpen} onClick={onToggleUnmapped}>
            {unmappedOpen ? 'ซ่อน' : 'ตรวจสอบและแก้ไข'}
          </Button>
          {unmappedOpen ? (
            <ul className="m-0 mt-2 grid list-none gap-1 pl-0 text-sm">
              {unmapped.map((badge) => (
                <li key={badge.badge_code}><code className="font-bold">{badge.badge_code}</code> · {badge.punch_count} ครั้ง · {badge.site_code || '-'}</li>
              ))}
            </ul>
          ) : null}
        </PhoneCallout>
      ) : null}
      <PhoneSection title="วันที่และตัวกรอง"><PhoneCard className={PHONE_PAD}>{filters}</PhoneCard></PhoneSection>
      <PhoneSection title="รายการวันนี้" meta={formatShortDate(selectedDate)}>
        {loading ? <PhoneCard><PhoneRow title="กำลังโหลด…" /></PhoneCard>
          : days.length ? rowList
            : <PhoneCard><PhoneRow title="ไม่พบข้อมูลเวลา" lines={['ลองเปลี่ยนวันที่ หรือนำเข้าไฟล์ .dat']} /></PhoneCard>}
        {days.length ? <p className="m-0 px-1 text-sm text-text-muted">แตะแถวเพื่อดูรายการสแกน: เข้า · ระหว่างวัน · ออก</p> : null}
      </PhoneSection>
      {corrections}
      {tools}
      {canMarkPresent ? (
        <PhoneActionBar>
          <Button type="button" variant="primary" className={PHONE_BTN} onClick={onMarkPresent} disabled={markDisabled}><Icon name="check" size={18} />ทำเครื่องหมายเข้างาน</Button>
          <p className="m-0 text-center text-sm text-text-muted">สำหรับ WFH / ประชุมยืนตอนเช้า — เลือกรายชื่อพนักงานแล้วบันทึก</p>
        </PhoneActionBar>
      ) : null}
    </PhoneStack>
  );
}

/** Date stepper plus ฝ่าย / พนักงาน, the filter card of H13. Controls are the desktop ones, restacked. */
export function AttendancePhoneFilters({ selectedDate, monthStart, today, loading, onStep, onDate, divisionControl, employeeControl }) {
  return (
    <>
      <FilterField label="วันที่" htmlFor="attendance-selected-date">
        <div className="flex min-w-0 items-center gap-2">
          <Button variant="secondary" onClick={() => onStep(-1)} disabled={loading || selectedDate <= monthStart} aria-label="วันก่อนหน้า" className="shrink-0"><Icon name="chevronLeft" /></Button>
          <ThaiDateInput id="attendance-selected-date" className="text-center" wrapperClassName="min-w-0 flex-1" value={selectedDate} min={monthStart} max={today} onChange={(event) => onDate(event.target.value || today)} />
          <Button variant="secondary" onClick={() => onStep(1)} disabled={loading || selectedDate >= today} aria-label="วันถัดไป" className="shrink-0"><Icon name="chevronRight" /></Button>
        </div>
      </FilterField>
      {divisionControl}
      {employeeControl}
    </>
  );
}

/** "เครื่องมือ HR": the monthly summary, the .dat import and the backfill, as the cards of H13. */
export function AttendanceHrTools({ canSummary, onSummary, canImport, canRequestCorrection, onRequestCorrection, importForm }) {
  if (!canSummary && !canImport && !canRequestCorrection) return null;
  return (
    <PhoneSection title="เครื่องมือ HR">
      {canSummary || canRequestCorrection ? (
        <PhoneCard>
          {canSummary ? <PhoneRow onClick={onSummary} title="สรุปรายเดือน" lines={['ดาวน์โหลดสรุปเวลาทำงานทั้งเดือนเป็นไฟล์ Excel (.xlsx)']} chevron /> : null}
          {canRequestCorrection ? <PhoneRow onClick={onRequestCorrection} title="ขอแก้ไขเวลาของฉัน" lines={['ยื่นคำขอแก้ไขเวลาสแกนนิ้วของคุณ']} chevron /> : null}
        </PhoneCard>
      ) : null}
      {canImport ? importForm : null}
    </PhoneSection>
  );
}

export function AttendanceImportCards({ devices, deviceCode, onDevice, onFile, importing, canSubmit, onSubmit, lastImport, recalculating, onRecalc }) {
  return (
    <>
      <PhoneCard className={PHONE_PAD}>
        <SafeForm className="grid gap-2.5" onSubmit={onSubmit}>
          <b className="text-lg">นำเข้าไฟล์ Attendance (.dat)</b>
          <FilterField label="เครื่องสแกน / สถานที่" htmlFor="attendance-import-device">
            <select id="attendance-import-device" value={deviceCode} onChange={(event) => onDevice(event.target.value)}>
              {devices.length === 0 ? <option value="">ไม่พบเครื่องสแกน</option>
                : devices.map((device) => <option key={device.device_code} value={device.device_code}>{device.site_name} · {device.device_name}</option>)}
            </select>
          </FilterField>
          <FileUploadField id="attendance-import-file" accept=".dat,text/plain" onChange={onFile} buttonLabel="เลือกไฟล์ .dat" />
          <Button type="submit" variant="secondary" className={PHONE_BTN} disabled={importing || !canSubmit}>{importing ? 'กำลังนำเข้า' : 'นำเข้าไฟล์'}</Button>
          {lastImport ? <p className="m-0 text-sm text-text-muted">ล่าสุด: {lastImport.status} เพิ่ม {lastImport.inserted_punch_count} · ข้าม {lastImport.skipped_punch_count} · ผิดพลาด {lastImport.error_count}</p> : null}
        </SafeForm>
      </PhoneCard>
      <PhoneCard className={PHONE_PAD}>
        <b className="text-lg">คำนวณข้อมูลย้อนหลัง</b>
        <p className="m-0 text-sm text-text-muted">สร้างสรุปเวลาเข้า-ออกรายวันจากรายการสแกนทั้งหมด ใช้เมื่อเปิดใช้งานครั้งแรก หรือหลังแก้ไขการแมปบัตร รายการที่ HR แก้ไขเองจะไม่ถูกเขียนทับ</p>
        <Button type="button" variant="secondary" className={PHONE_BTN} onClick={onRecalc} disabled={recalculating}>{recalculating ? 'กำลังคำนวณ' : 'คำนวณข้อมูลย้อนหลัง'}</Button>
      </PhoneCard>
    </>
  );
}

export { DayRows };
