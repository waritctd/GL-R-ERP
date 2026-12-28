import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { hasPermission } from '../../app/permissions.js';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Avatar } from '../../components/common/Avatar.jsx';
import { Breadcrumbs } from '../../components/common/Breadcrumbs.jsx';
import { Button } from '../../components/common/Button.jsx';
import { CollapsibleSection } from '../../components/common/CollapsibleSection.jsx';
import { EmptyState } from '../../components/common/EmptyState.jsx';
import { DetailHero, FieldList, InfoGrid } from '../../components/common/FieldList.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { PageStack } from '../../components/common/Layout.jsx';
import { OverflowMenu } from '../../components/common/OverflowMenu.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { PHONE_BTN, PhoneCard, PhoneKv, PhonePill, PhoneRow, PhoneSection, PhoneSegmented, PILL_TONE } from '../../components/common/phone.jsx';
import { PhoneActionBar, PhoneHeader } from '../../components/layout/PhoneShell.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { cn } from '../../utils/cn.js';
import { formatAddress, formatMoney, formatThaiDate } from '../../utils/format.js';
import { SalaryDocumentPanel } from '../salaryDocuments/SalaryDocumentPanel.jsx';
import { TaxAllowanceDrilldown } from '../taxAllowance/TaxAllowanceDrilldown.jsx';
import { EmployeeFormModal } from './EmployeeFormModal.jsx';
import { ResetPasswordDialog } from './ResetPasswordDialog.jsx';

// H03: the shorter phone tab words and what each other section holds.
const PHONE_TABS = {
  personal: { label: 'ส่วนตัว' },
  employment: { label: 'การจ้างงาน', hint: 'ฝ่าย แผนก ตำแหน่ง ระดับ วันที่เริ่มงาน และค่าตอบแทน' },
  history: { label: 'ประวัติ', hint: 'การมอบหมายงาน และเงินเดือน' },
  sensitive: { label: 'อ่อนไหว', title: 'ข้อมูลอ่อนไหว', hint: 'บัตรประชาชน ภาษี ประกันสังคม กองทุน และ ล.ย.01' },
};
// The record's field lists read as label-left / value-right rows on a phone.
const PHONE_FIELDS = 'mobile:[&_dl>div]:flex mobile:[&_dl>div]:items-baseline mobile:[&_dl>div]:justify-between mobile:[&_dl>div]:gap-3 mobile:[&_dd]:m-0 mobile:[&_dd]:text-right';

const tabDefs = [
  { id: 'personal', label: 'ข้อมูลส่วนตัว', icon: 'user' },
  { id: 'employment', label: 'การจ้างงาน', icon: 'briefcase' },
  { id: 'history', label: 'ประวัติ', icon: 'clock' },
  { id: 'sensitive', label: 'ข้อมูลอ่อนไหว', icon: 'shield', restricted: true },
];

export function EmployeeDetailPage({ user, onUpdateEmployee, showToast }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const [activeTab, setActiveTab] = useState('personal');
  const [editing, setEditing] = useState(false);
  const [resettingPassword, setResettingPassword] = useState(false);
  // canManageEmployees is ['hr'], which mirrors EmployeeController#resetPassword's
  // `sessions.requireAnyRole(user, "hr")` exactly.
  const canManage = hasPermission(user.role, 'canManageEmployees');
  const canSeeSensitive = hasPermission(user.role, 'canViewSensitiveEmployeeData');

  const onBack = () => navigate('/employees');

  const employeeQuery = useQuery({
    queryKey: queryKeys.employeeDetail(id),
    queryFn: () => api.employees.get(id).then((response) => response.employee),
    enabled: !!id,
  });
  const employee = employeeQuery.data ?? null;

  if (!employee) {
    if (employeeQuery.isLoading) {
      return <EmptyState title="กำลังโหลดข้อมูลพนักงาน" />;
    }
    return <EmptyState title="ไม่พบข้อมูลพนักงาน" description="กลับไปเลือกรายชื่อพนักงานอีกครั้ง" />;
  }

  const visibleTabs = tabDefs.filter((tab) => !tab.restricted || canSeeSensitive);

  async function submitEdit(payload) {
    // Pass the URL id so the query-key invalidated in useHrData (`employeeDetail(id)`) matches this page's query
    // key exactly.
    try {
      await onUpdateEmployee(id, payload);
    } catch {
      return; // useHrData shows why; the form stays open with what was typed.
    }
    setEditing(false);
  }

  return (
    <PageStack>
      {isMobile ? (
        <>
          <PhoneHeader title={employee.nameTh} back={{ to: '/employees', label: 'พนักงาน' }} />
          <header className="grid gap-1.5 px-1">
            <Avatar employee={employee} size="xl" />
            <h2 className="m-0 text-2xl font-extrabold">{employee.nameTh}</h2>
            <p className="m-0 text-md text-text-muted">{employee.nameEn} · ชื่อเล่น {employee.nickName}</p>
            <span className="flex flex-wrap gap-2">
              <PhonePill tone={PILL_TONE[employee.statusTone] ?? 'neutral'}>{employee.statusTh}</PhonePill>
              <PhonePill><code>{employee.code}</code></PhonePill>
            </span>
            <PhoneKv label="ตำแหน่ง">{employee.positionTh}</PhoneKv>
            <PhoneKv label="ฝ่าย · แผนก">{employee.divisionTh} · {employee.departmentTh}</PhoneKv>
          </header>
          <PhoneSegmented
            items={visibleTabs.map((tab) => ({ id: tab.id, label: PHONE_TABS[tab.id].label }))}
            value={activeTab}
            onChange={setActiveTab}
            label="ส่วนของข้อมูลพนักงาน"
          />
        </>
      ) : (
        <>
      <Breadcrumbs items={[{ label: 'พนักงานทั้งหมด', onClick: onBack }, { label: employee.nameTh }]} />
      <Button type="button" variant="text" onClick={onBack}>
        <Icon name="chevronLeft" />
        กลับไปรายชื่อพนักงาน
      </Button>

      <DetailHero>
        <Avatar employee={employee} size="xl" />
        <div>
          <h1>{employee.nameTh}</h1>
          <p>{employee.nameEn} · ชื่อเล่น {employee.nickName}</p>
          <div className="flex flex-wrap gap-x-5 gap-y-[10px] mt-3 text-text-secondary text-sm [&_span]:inline-flex [&_span]:gap-[7px] [&_span]:items-center">
            <span><Icon name="badge" /> <code>{employee.code}</code></span>
            <span><Icon name="briefcase" /> {employee.positionTh}</span>
            <span><Icon name="building" /> {employee.divisionTh} · {employee.departmentTh}</span>
          </div>
        </div>
        <StatusBadge tone={employee.statusTone}>{employee.statusTh}</StatusBadge>
        {canManage ? (
          <div className="flex items-center gap-2">
            <Button type="button" onClick={() => setEditing(true)}>
              <Icon name="pencil" />
              แก้ไข
            </Button>
            {/* Reset-password sits in the overflow rather than beside แก้ไข: it is destructive (the employee's current
             * password stops working immediately) and rare (onboarding or a lockout), so it gets one deliberate extra step
             * instead of sitting flush against the everyday edit control. */}
            <OverflowMenu
              items={[{
                key: 'reset-password',
                label: 'ตั้งรหัสผ่านชั่วคราว',
                icon: 'lock',
                tone: 'danger',
                onSelect: () => setResettingPassword(true),
                testId: 'reset-password-action',
              }]}
            />
          </div>
        ) : null}
      </DetailHero>

      <nav className="flex gap-[2px] border-b border-border-input overflow-x-auto" aria-label="Employee detail sections">
        {visibleTabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={cn(
              'inline-flex items-center gap-[7px] min-h-[44px] px-[14px] border-0 border-b-2 border-transparent bg-transparent text-text-muted font-bold whitespace-nowrap',
              activeTab === tab.id ? 'text-primary border-b-primary' : '',
            )}
            onClick={() => setActiveTab(tab.id)}
          >
            <Icon name={tab.icon} />
            {tab.label}
          </button>
        ))}
      </nav>
        </>
      )}

      <div className={cn('grid min-w-0 gap-4', PHONE_FIELDS)}>
        {/* Mirrors SalaryDocumentController: only HR and CEO issue in someone else's name. */}
        {activeTab === 'personal' && ['hr', 'ceo'].includes(user.role) ? <SalaryDocumentPanel key={employee.id} employeeId={employee.id} /> : null}
        {activeTab === 'personal' ? <PersonalTab employee={employee} /> : null}
        {activeTab === 'employment' ? <EmploymentTab employee={employee} canSeeSalary={canSeeSensitive} /> : null}
        {activeTab === 'history' ? <HistoryTab employee={employee} canSeeSalary={canSeeSensitive} /> : null}
        {activeTab === 'sensitive' && canSeeSensitive ? <SensitiveTab employee={employee} /> : null}
      </div>

      {isMobile && activeTab === 'personal' ? (
        <PhoneSection title="ส่วนอื่นของข้อมูลพนักงาน" meta="แตะแถบด้านบนเพื่อสลับ">
          <PhoneCard>
            {visibleTabs.filter((tab) => tab.id !== 'personal').map((tab) => (
              <PhoneRow
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                title={PHONE_TABS[tab.id].title ?? PHONE_TABS[tab.id].label}
                lines={[PHONE_TABS[tab.id].hint]}
                trailing={tab.restricted ? <PhonePill tone="info">PDPA</PhonePill> : null}
                chevron
              />
            ))}
          </PhoneCard>
        </PhoneSection>
      ) : null}

      {isMobile && canManage ? (
        <PhoneActionBar>
          <Button type="button" className={PHONE_BTN} onClick={() => setEditing(true)}><Icon name="pencil" />แก้ไขข้อมูลพนักงาน</Button>
          <Button type="button" variant="secondary" className={cn(PHONE_BTN, 'text-danger')} data-testid="reset-password-action" onClick={() => setResettingPassword(true)}><Icon name="lock" />ตั้งรหัสผ่านชั่วคราว</Button>
        </PhoneActionBar>
      ) : null}

      {editing ? <EmployeeFormModal employee={employee} onClose={() => setEditing(false)} onSubmit={submitEdit} /> : null}

      {/* `canManage &&` is defence in depth: the trigger is already HR-gated above, so this only matters if the menu
       * is ever moved. The server gate is what actually enforces this. */}
      {resettingPassword && canManage ? (
        <ResetPasswordDialog
          employee={employee}
          onClose={() => setResettingPassword(false)}
          onConfirm={async () => {
            const response = await api.employees.resetPassword(employee.id);
            // The toast deliberately does NOT carry the password — toast text is retained and re-rendered by the app
            // shell, well outside this dialog's lifetime.
            showToast?.('success', `ตั้งรหัสผ่านชั่วคราวให้ ${employee.nameTh} แล้ว`);
            return response.temporaryPassword;
          }}
        />
      ) : null}
    </PageStack>
  );
}

function PersonalTab({ employee }) {
  return (
    <InfoGrid two className="items-start">
      <CollapsibleSection title="ข้อมูลส่วนบุคคล" collapsible={false}>
        <FieldList>
          <div><dt>คำนำหน้า · เพศ</dt><dd>{employee.titleTh} · {employee.genderTh}</dd></div>
          <div><dt>วันเกิด</dt><dd>{formatThaiDate(employee.birthDate)} ({employee.age} ปี)</dd></div>
          <div><dt>สัญชาติ</dt><dd>{employee.nationality}</dd></div>
          <div><dt>สถานภาพ</dt><dd>{employee.maritalStatus}</dd></div>
        </FieldList>
      </CollapsibleSection>
      <CollapsibleSection title="ช่องทางติดต่อ" collapsible={false}>
        <FieldList>
          <div><dt>อีเมล</dt><dd>{employee.email}</dd></div>
          <div><dt>เบอร์โทรศัพท์</dt><dd>{employee.phone}</dd></div>
          <div><dt>บัตรพนักงาน</dt><dd><code>{employee.badge}</code></dd></div>
        </FieldList>
      </CollapsibleSection>
      <CollapsibleSection title="ที่อยู่ปัจจุบัน" collapsible={false}>
        <p className="leading-[1.7] text-text-secondary">{formatAddress(employee.currentAddress)}</p>
      </CollapsibleSection>
      <CollapsibleSection title="ผู้ติดต่อฉุกเฉิน" collapsible={false}>
        <FieldList>
          <div><dt>ชื่อ</dt><dd>{employee.emergencyContact.name}</dd></div>
          <div><dt>ความสัมพันธ์</dt><dd>{employee.emergencyContact.relationship}</dd></div>
          <div><dt>เบอร์โทร</dt><dd>{employee.emergencyContact.phone}</dd></div>
        </FieldList>
      </CollapsibleSection>
    </InfoGrid>
  );
}

function EmploymentTab({ employee, canSeeSalary }) {
  return (
    <InfoGrid two className="items-start">
      <CollapsibleSection title="การมอบหมายงานปัจจุบัน" collapsible={false}>
        <FieldList>
          <div><dt>ฝ่าย</dt><dd>{employee.divisionTh}</dd></div>
          <div><dt>แผนก</dt><dd>{employee.departmentTh}</dd></div>
          <div><dt>ตำแหน่ง</dt><dd>{employee.positionTh}</dd></div>
          <div><dt>ระดับ</dt><dd><code>{employee.level}</code></dd></div>
          <div><dt>สถานที่ทำงาน</dt><dd>{employee.locationTh}</dd></div>
          <div><dt>รายงานต่อ</dt><dd>{employee.reportsTo}</dd></div>
          <div><dt>วันที่เริ่มงาน</dt><dd>{formatThaiDate(employee.hireDate)}</dd></div>
          <div><dt>วันที่บรรจุ</dt><dd>{formatThaiDate(employee.confirmationDate)}</dd></div>
        </FieldList>
      </CollapsibleSection>
      <CollapsibleSection title="ค่าตอบแทน" collapsible={false}>
        {canSeeSalary ? (
          <>
            <div className="mt-3 text-text text-3xl font-extrabold">{formatMoney(employee.salary)}</div>
            {/* "ต่อเดือน" (per month) was hardcoded regardless of pay type, so a daily-rate ('D') employee read as "฿450 /
             * ต่อเดือน · รายวัน" -- per month, daily -- contradicting itself. */}
            <span className="text-text-secondary text-sm">
              {employee.payType === 'รายวัน' ? 'ต่อวัน' : 'ต่อเดือน'} · {employee.payType}
            </span>
          </>
        ) : (
          <p className="mt-3 text-text-muted">แสดงเฉพาะบทบาท HR และ ADMIN</p>
        )}
      </CollapsibleSection>
    </InfoGrid>
  );
}

function HistoryTab({ employee, canSeeSalary }) {
  return (
    <InfoGrid two className="items-start">
      <CollapsibleSection title="ประวัติการมอบหมายงาน" collapsible={false}>
        <div className="grid gap-2.5">
          {employee.assignments.map((assignment) => (
            <div
              key={`${assignment.from}-${assignment.title}`}
              className={`pb-[18px] pl-[15px] border-l-[3px] ${assignment.current ? 'border-accent' : 'border-border-subtle'}`}
            >
              <strong>{assignment.title}</strong>
              <span className="block text-text-muted">{assignment.division} · {assignment.department}</span>
              <small className="block text-text-muted">{formatThaiDate(assignment.from)} - {assignment.to ? formatThaiDate(assignment.to) : 'ปัจจุบัน'}</small>
            </div>
          ))}
        </div>
      </CollapsibleSection>
      <CollapsibleSection title="ประวัติเงินเดือน" collapsible={false}>
        {canSeeSalary ? (
          <div className="salary-history">
            {employee.salaryHistory.map((item) => (
              <div key={`${item.date}-${item.newSalary}`}>
                <span>
                  <strong>{formatMoney(item.newSalary)}</strong>
                  <small>{formatThaiDate(item.date)} · {item.note}</small>
                </span>
                <small>จาก {formatMoney(item.oldSalary)}</small>
              </div>
            ))}
          </div>
        ) : <p className="muted">แสดงเฉพาะบทบาท HR และ ADMIN</p>}
      </CollapsibleSection>
    </InfoGrid>
  );
}

function SensitiveTab({ employee }) {
  return (
    <>
      <CollapsibleSection
        title="ข้อมูลอ่อนไหว"
        collapsible={false}
        headerRight={<StatusBadge tone="teal">PDPA</StatusBadge>}
      >
        <FieldList columns={3}>
          <div><dt>เลขบัตรประชาชน</dt><dd><code>{employee.sensitive.nationalId}</code></dd></div>
          <div><dt>เลขประจำตัวผู้เสียภาษี</dt><dd><code>{employee.sensitive.taxId}</code></dd></div>
          <div><dt>เลขประกันสังคม</dt><dd><code>{employee.sensitive.socialSecurityNo}</code></dd></div>
          <div><dt>โรงพยาบาลประกันสังคม</dt><dd>{employee.sensitive.socialSecurityHospital}</dd></div>
          <div><dt>กองทุนสำรองเลี้ยงชีพ</dt><dd><code>{employee.sensitive.providentFundNo}</code></dd></div>
        </FieldList>
      </CollapsibleSection>

      {/* ล.ย.01 lives in this tab, not in "การจ้างงาน": a declaration names dependants, health and life insurance,
       * and disability status — the same PDPA-shaped material as the block above, and a stricter audience than the
       * page itself (canViewSensitiveEmployeeData is hr-only, canViewEmployees is too). */}
      <CollapsibleSection title="ค่าลดหย่อนภาษี (ล.ย.01)" collapsible={false}>
        <TaxAllowanceDrilldown
          employeeId={employee.id}
          employeeCode={employee.code}
          taxYear={new Date().getFullYear()}
        />
      </CollapsibleSection>
    </>
  );
}
