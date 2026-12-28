import { Link } from 'react-router-dom';
import { PhoneBell, PhoneHeader } from '../../components/layout/PhoneShell.jsx';
import { PILL_TONE, PHONE_PAD, PhoneCard, PhonePill, PhoneRow, PhoneSection, PhoneStack } from '../../components/common/phone.jsx';
import { formatShortDate, requestStatus } from '../../utils/format.js';

// The HR home on a phone (board H01). Desktop keeps HrOverview's own layout.
const BLEED = 'mobile:-mt-[var(--deal-scroll-pad-y)] mobile:-mr-[var(--deal-scroll-pad-x)] mobile:-ml-[var(--deal-scroll-pad-left)]';

function Tile({ value, label, tone }) {
  return (
    <div className="rounded-md bg-surface-subtle px-1 py-3 text-center">
      <div className={`text-2xl font-bold tabular-nums ${tone}`}>{value}</div>
      <div className="text-sm text-text-muted">{label}</div>
    </div>
  );
}

const countPill = (value) => <PhonePill tone="warn">{value}</PhonePill>;
const viewLink = <span className="text-phone-md font-bold text-link">ดูสถานะ</span>;
const value = (n) => <span className="whitespace-nowrap text-phone-md font-bold tabular-nums">{n}</span>;

export function HrPhoneHome({ stats, pendingTaxAllowance, payrollDetail, profileRequests = [] }) {
  const recent = profileRequests.slice(0, 3);
  return (
    <PhoneStack>
      <PhoneHeader title="หน้าหลัก" action={<PhoneBell />} />
      <header className={`grid gap-2 bg-surface px-4 pt-3 pb-3.5 ${BLEED}`}>
        <h2 className="m-0 text-xl-minus font-bold leading-[1.25]">สวัสดี ฝ่ายบุคคล</h2>
        <p className="m-0 text-md text-text-muted">งานบุคคลวันนี้ · การลงเวลา · รอบเงินเดือน</p>
      </header>

      <PhoneSection title="ต้องดำเนินการ">
        <PhoneCard>
          <PhoneRow to="/requests" title="คำขอแก้ไขข้อมูลรออนุมัติ" lines={['ตรวจค่าเดิม → ค่าใหม่']} trailing={countPill(stats.pendingProfileRequests)} />
          <PhoneRow to="/tax-allowance-review?status=PENDING" title="แบบแจ้ง ล.ย.01 (ค่าลดหย่อนภาษี)" lines={['รอตรวจ']} trailing={countPill(pendingTaxAllowance)} />
          <PhoneRow title="แจ้งเตือนยังไม่อ่าน" trailing={countPill(stats.unreadNotifications)} />
        </PhoneCard>
      </PhoneSection>

      <PhoneSection title="รอบเงินเดือน">
        <PhoneCard>
          <PhoneRow to="/payroll" title="รอบเงินเดือน" lines={[payrollDetail]} trailing={<span className="text-phone-md font-bold text-link">ไปที่หน้าเงินเดือน</span>} />
        </PhoneCard>
      </PhoneSection>

      <PhoneSection title="การลงเวลาวันนี้" meta={<Link to="/attendance" className="font-bold text-link no-underline">ดูรายละเอียด</Link>}>
        <PhoneCard className={PHONE_PAD}>
          <div className="grid grid-cols-3 gap-2">
            <Tile value={stats.todayPresent} label="มาแล้ว" tone="text-success-dark" />
            <Tile value={stats.lateToday} label="มาสาย" tone="text-warning-dark" />
            <Tile value={stats.missingCheckout} label="ยังไม่ออก" tone="text-info" />
          </div>
        </PhoneCard>
      </PhoneSection>

      <PhoneSection title="ภาพรวมลา / OT">
        <p className="m-0 px-1 text-md text-text-muted">คำขอลา ฝ่ายบุคคลอนุมัติได้ · OT อนุมัติโดยหัวหน้าฝ่าย/CEO ฝ่ายบุคคลดูอย่างเดียว</p>
        <PhoneCard>
          <PhoneRow to="/leave" title="คำขอลารออนุมัติ" trailing={<>{value(stats.pendingLeave)}{viewLink}</>} />
          <PhoneRow to="/overtime" title="OT รออนุมัติ" trailing={<>{value(stats.pendingOvertime)}{viewLink}</>} />
        </PhoneCard>
      </PhoneSection>

      <PhoneSection title="พนักงาน">
        <PhoneCard>
          <PhoneRow to="/employees" title="พนักงานทั้งหมด" lines={[`ปฏิบัติงานอยู่ ${stats.activeCount}`]} trailing={value(stats.totalCount)} />
        </PhoneCard>
      </PhoneSection>

      <PhoneSection title="จำนวนพนักงานตามฝ่าย">
        <PhoneCard className={PHONE_PAD}>
          {stats.divisionRows.map(({ division, count }) => (
            <div key={division.id} className="grid gap-1">
              <div className="flex justify-between gap-3 text-phone-md"><span className="text-text-muted">{division.th}</span><b className="tabular-nums">{count}</b></div>
              <div className="h-1.5 overflow-hidden rounded-pill bg-surface-subtle" role="img" aria-label={`${division.th} ${count} คน`}>
                <i className="block h-full bg-success" style={{ width: `${Math.max(8, Math.round((count / stats.maxHeadcount) * 100))}%` }} />
              </div>
            </div>
          ))}
        </PhoneCard>
      </PhoneSection>

      {recent.length > 0 ? (
        <PhoneSection title="คำขอล่าสุด" meta={<Link to="/requests" className="font-bold text-link no-underline">ดูทั้งหมด</Link>}>
          <PhoneCard>
            {recent.map((request) => {
              const status = requestStatus(request.status);
              return (
                <PhoneRow
                  key={request.id}
                  title={request.employee?.nameTh}
                  lines={[`ขอแก้ไข${request.fieldLabel} · ${formatShortDate(request.requestedAt)}`]}
                  trailing={<PhonePill tone={PILL_TONE[status.tone]}>{status.label}</PhonePill>}
                />
              );
            })}
          </PhoneCard>
        </PhoneSection>
      ) : null}
    </PhoneStack>
  );
}
