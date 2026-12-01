import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { buttonVariants } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { PHONE_BTN, PILL_TONE, PhoneCallout, PhonePill, PhoneRow, PhoneSection, PhoneStack } from '../../components/common/phone.jsx';
import { PhoneActionBar, PhoneHeader } from '../../components/layout/PhoneShell.jsx';
import { cn } from '../../utils/cn.js';
import { addDaysIso, bangkokTodayIso, formatBangkokTime } from '../../utils/format.js';
import { canSubmitOwnLeave } from '../leave/leaveSurfaceTabs.js';
import { NO_CHAIN, TAX_TASKS, WEEKDAYS_SHORT, chainSteps, thaiDate, weekdayIndex } from './EmployeeDeskHome.jsx';

// The employee home on a phone (board M92). Desktop is EmployeeDeskHome (DK01).

function Chain({ row }) {
  if (NO_CHAIN.has(row.status)) return null;
  return chainSteps(row).map((step, index) => (
    <span key={step.label}>
      {index > 0 ? ' › ' : null}
      {step.now ? <b>{step.label}</b> : step.label}
    </span>
  ));
}

export function EmployeePhoneHome({ title, subtitle, rows, today, user, taxAllowanceSummary }) {
  const todayIso = bangkokTodayIso();
  const to = addDaysIso(todayIso, 90);
  const calendar = useQuery({
    queryKey: queryKeys.leaveCalendarContext(todayIso, to),
    queryFn: () => api.leave.calendarContext({ from: todayIso, to }).then((response) => response.calendarContext),
  });
  const holidays = [...(calendar.data?.holidays ?? [])].sort((a, b) => a.holidayDate.localeCompare(b.holidayDate)).slice(0, 4);
  const checkedIn = Boolean(today?.check_in);
  const statusKey = taxAllowanceSummary?.statusInfo?.key;
  const task = TAX_TASKS[statusKey];
  const taskNote = (statusKey === 'REJECTED' && taxAllowanceSummary.statusInfo.note) || task?.[1];
  // The leave/OT lists also return direct reports (and everything, for HR/CEO): this page is the caller's own.
  const listed = rows.filter((row) => row.request.employeeId == null || !['leave', 'ot'].includes(row.type)
    || Number(row.request.employeeId) === Number(user?.employeeId)).slice(0, 8);

  return (
    <PhoneStack>
      <PhoneHeader hidden />
      <header className="grid bg-surface px-4 pt-3 pb-1 mobile:-mt-[var(--deal-scroll-pad-y)] mobile:-mr-[var(--deal-scroll-pad-x)] mobile:-ml-[var(--deal-scroll-pad-left)]">
        <p className="m-0 mb-2 text-md leading-[1.5] text-text-muted">{subtitle}</p>
        <h1 className="m-0 text-3xl font-bold leading-[1.4]">{title}</h1>
      </header>

      <PhoneSection title="วันนี้">
        <Link to="/attendance" className="flex items-center gap-3 rounded-md border border-solid border-border bg-surface px-4 py-3.5 text-text no-underline">
          <span className={cn('grid size-10 flex-none place-items-center rounded-md', checkedIn ? 'bg-success-bg text-success-dark' : 'bg-warning-bg text-warning-dark')}>
            <Icon name="badgeCheck" size={22} />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <b className="text-lg">{checkedIn ? 'เข้างานแล้ว' : 'ยังไม่ลงเวลา'}</b>
            <small className="text-sm text-text-muted">{checkedIn ? `เข้างาน ${formatBangkokTime(today.check_in)} น.` : 'วันนี้ยังไม่มีการสแกนเข้างาน'}</small>
          </span>
          <span className="text-right text-phone-md font-bold text-link">
            {checkedIn ? <>ลงเวลาออกงาน<br />ดูเวลาทำงาน</> : 'ลงเวลาเข้างาน'}
          </span>
          <Icon name="chevronRight" size={18} className="flex-none text-text-muted" />
        </Link>
        {task ? (
          <>
            <PhoneCallout tone="warn" icon="fileText"><b>{task[0]}</b><br />{taskNote}</PhoneCallout>
            <Link to="/tax-allowance" className={cn(buttonVariants({ variant: 'secondary' }), PHONE_BTN, 'no-underline')}>{task[2]}</Link>
          </>
        ) : null}
      </PhoneSection>

      <PhoneSection title="คำขอของฉัน" meta={`ล่าสุด ${listed.length} รายการ`}>
        <div className="overflow-hidden rounded-md border border-solid border-border bg-surface">
          {listed.length === 0 ? (
            <p className="m-0 px-4 py-6 text-center text-text-muted">ยังไม่มีคำขอล่าสุด</p>
          ) : listed.map((row) => (
            <PhoneRow
              key={row.id}
              align="start"
              title={row.type === 'ot' ? `OT ${thaiDate(row.date)}` : row.title}
              lines={[thaiDate(row.date), NO_CHAIN.has(row.status) || row.statusInfo.tone === 'danger' ? null : <Chain row={row} />]}
              trailing={<PhonePill tone={PILL_TONE[row.statusInfo.tone]}>{row.statusInfo.label}</PhonePill>}
            />
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Link to="/employee-requests" className={cn(buttonVariants({ variant: 'secondary' }), 'min-h-12 text-link no-underline')}>ดูคำขอทั้งหมด</Link>
          <Link to="/employee-requests?tab=ot" className={cn(buttonVariants({ variant: 'secondary' }), 'min-h-12 text-link no-underline')}>ขอ OT</Link>
        </div>
      </PhoneSection>

      <PhoneSection title="วันหยุดที่จะถึง">
        <div className="overflow-hidden rounded-md border border-solid border-border bg-surface">
          {holidays.length === 0 ? (
            <p className="m-0 px-4 py-4 text-sm text-text-muted">
              {calendar.isError ? 'โหลดข้อมูลวันหยุดไม่สำเร็จ' : calendar.data ? 'ไม่มีวันหยุดบริษัทในช่วงที่แสดงนี้' : 'กำลังโหลดข้อมูลวันหยุด...'}
            </p>
          ) : holidays.map((holiday) => (
            <PhoneRow key={holiday.holidayDate} title={`${WEEKDAYS_SHORT[weekdayIndex(holiday.holidayDate)]} ${thaiDate(holiday.holidayDate)}`} lines={[holiday.nameTh]} />
          ))}
        </div>
      </PhoneSection>

      {/* hr/ceo cannot file their own leave (/leave/new refuses them). */}
      {canSubmitOwnLeave(user) ? (
        <PhoneActionBar>
          <Link to="/leave/new" className={cn(buttonVariants({ variant: 'primary' }), PHONE_BTN, 'no-underline')}>
            <Icon name="plus" size={18} />ขอลา
          </Link>
        </PhoneActionBar>
      ) : null}
    </PhoneStack>
  );
}
