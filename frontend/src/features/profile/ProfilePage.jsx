import { useMemo, useState } from 'react';
import { Avatar } from '../../components/common/Avatar.jsx';
import { Button } from '../../components/common/Button.jsx';
import { DeskDl, DeskHead, deskPage, DeskPanel, deskStack, deskTable, DeskTag } from '../../components/common/desk.jsx';
import { EmptyState } from '../../components/common/EmptyState.jsx';
import { DetailHero } from '../../components/common/FieldList.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { Panel, PageStack } from '../../components/common/Layout.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { useIsDesktop } from '../../hooks/useIsMobile.js';
import { cn } from '../../utils/cn.js';
import { formatAddress, formatShortDate, initialsFromName, requestStatus } from '../../utils/format.js';
import { TaxAllowanceSummaryPanel } from '../taxAllowance/TaxAllowanceSummaryPanel.jsx';
import { ChangeRequestModal } from './ChangeRequestModal.jsx';
import { SignatureCard } from './SignatureCard.jsx';

// Quotation v2's approver signature card: "self, ceo, or admin capability" may WRITE it, but this card only
// ever renders for the user's OWN profile, so the narrower "self" half of that gate is all this needs.
const SIGNATURE_CARD_ROLES = new Set(['ceo', 'sales_manager', 'sales']);

const MY_REQUESTS_TABLE_GRID = 'grid-cols-[minmax(0,1.2fr)_minmax(0,2fr)_minmax(0,2fr)_minmax(0,0.9fr)_minmax(0,1fr)] nav-drawer:min-w-[900px] reflow-cards';

const TAG_TONES = { success: 'ok', warning: 'warn', danger: 'bad' };
const DECIDED_COLORS = { approved: 'text-success-dark', rejected: 'text-danger-dark' };
const thaiDate = new Intl.DateTimeFormat('th-TH', { day: 'numeric', month: 'short', year: 'numeric' });
// A bare "YYYY-MM-DD" would be read as UTC midnight, so pin it to local midnight (same rule as formatShortDate).
const deskDate = (value) => (value ? thaiDate.format(new Date(value.length === 10 ? `${value}T00:00:00` : value)) : '-');

export function ProfilePage({ user, employee, profileRequests, onCreateRequest, taxAllowanceSummary }) {
  const [requestField, setRequestField] = useState(null);
  const isDesktop = useIsDesktop();
  // Identity-gated, not role-gated: every role reaches /profile under the self-service lock, so whether the
  // "ขอแก้ไข" button shows depends on being linked to an employee record at all, not on which role that link
  // has.
  const canRequestChange = !!user.employeeId;
  const pendingKeys = useMemo(
    () => new Set(profileRequests.filter((request) => request.status === 'pending').map((request) => request.fieldKey)),
    [profileRequests],
  );
  const pendingCount = profileRequests.filter((request) => request.status === 'pending').length;

  // `displayValue` exists only for address: the row shows the complete address, but the change request still
  // carries `line1` as its old value. Approving an address request calls EmployeeRepository.updateAddressLine,
  // which writes only `house_no` — district/province/postal_code are untouched columns.
  const requestableFields = [
    { fieldKey: 'phone', fieldLabel: 'เบอร์โทรศัพท์', oldValue: employee?.phone, icon: 'phone' },
    { fieldKey: 'email', fieldLabel: 'อีเมล', oldValue: employee?.email, icon: 'mail' },
    {
      fieldKey: 'address',
      fieldLabel: 'ที่อยู่ปัจจุบัน',
      oldValue: employee?.currentAddress?.line1,
      displayValue: formatAddress(employee?.currentAddress),
      icon: 'home',
    },
    { fieldKey: 'emergency', fieldLabel: 'ผู้ติดต่อฉุกเฉิน', oldValue: `${employee?.emergencyContact?.name} · ${employee?.emergencyContact?.phone}`, icon: 'badgeCheck' },
  ];

  async function submitRequest(payload) {
    await onCreateRequest(payload);
    setRequestField(null);
  }

  function changeButton(field, className) {
    return canRequestChange ? (
      <Button
        type="button"
        variant="secondary"
        className={className}
        onClick={() => setRequestField(field)}
        disabled={pendingKeys.has(field.fieldKey)}
      >
        {pendingKeys.has(field.fieldKey) ? 'รออนุมัติ' : 'ขอแก้ไข'}
      </Button>
    ) : null;
  }

  // Newest request per field; the full history stays in its own table below.
  const latestByField = (fieldKey) => profileRequests
    .filter((request) => request.fieldKey === fieldKey)
    .reduce((a, b) => (!a || b.requestedAt > a.requestedAt ? b : a), null);

  const header = <PageHeader title="ข้อมูลของฉัน" subtitle={`${employee?.positionTh || ''} · ${employee?.divisionTh || ''}`} />;
  const taxPanel = <TaxAllowanceSummaryPanel summary={taxAllowanceSummary} />;
  const signatureCard = SIGNATURE_CARD_ROLES.has(user.role) ? <SignatureCard user={user} /> : null;
  const modal = requestField ? <ChangeRequestModal key="change-request" requestField={requestField} onClose={() => setRequestField(null)} onSubmit={submitRequest} /> : null;
  const emptyHistory = (
    <EmptyState
      icon="clipboard"
      title="ยังไม่มีคำขอแก้ไข"
      description={canRequestChange ? 'กด "ขอแก้ไข" ที่ข้อมูลติดต่อด้านบนเพื่อส่งคำขอ' : undefined}
    />
  );
  // The full request table, absorbed from the former /my-requests page — same `ownRequests` data, so a separate
  // page only split one story in two. `.table-panel` is a sibling of the panel above, never nested.
  const historyPanel = (
    <Panel flush>
      <div className="flex items-center justify-between gap-[14px] py-4 px-5 border-b border-border">
        <h2 className="m-0 text-lg">คำขอแก้ไขของฉัน</h2>
        {pendingCount > 0 ? (
          <span className="!text-xs !text-text-muted">{pendingCount} คำขอรออนุมัติ</span>
        ) : null}
      </div>
      <div className={`${MY_REQUESTS_TABLE_GRID} table-head`}>
        <span>ข้อมูลที่ขอแก้</span>
        <span>ค่าเดิม</span>
        <span>ค่าใหม่</span>
        <span>วันที่</span>
        <span>สถานะ</span>
      </div>
      {profileRequests.length === 0 ? (
        emptyHistory
      ) : profileRequests.map((request) => {
        const status = requestStatus(request.status);
        return (
          <div className={`${MY_REQUESTS_TABLE_GRID} data-row`} key={request.id}>
            <StatusBadge tone="indigo">{request.fieldLabel}</StatusBadge>
            <span className="old-value">{request.oldValue}</span>
            <strong>{request.newValue}</strong>
            <span>{formatShortDate(request.requestedAt)}</span>
            <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
          </div>
        );
      })}
    </Panel>
  );

  if (isDesktop) {
    return (
      <div className={deskPage}>
        <DeskHead
          title="ข้อมูลของฉัน"
          sub={<>{employee?.positionTh || ''} · {employee?.divisionTh || ''} · คำขอแก้ไขรออนุมัติ <b className="tabular-nums text-text">{pendingCount}</b></>}
        />
        <div className="grid grid-cols-[300px_minmax(0,1fr)] items-start gap-[18px]">
          <div className={deskStack}>
            <DeskPanel aria-label="พนักงาน" className="[&_dt]:leading-[1.45]">
              <div className="flex items-center gap-3.5 px-5 py-[18px]">
                <span aria-hidden="true" className="grid h-14 w-14 flex-none place-items-center rounded-pill bg-primary-bg text-[length:20px] font-bold text-primary">
                  {employee?.initials || initialsFromName(employee?.nameTh)}
                </span>
                <div className="min-w-0 [overflow-wrap:anywhere]">
                  <h2 className="m-0 text-[length:18px] font-bold leading-[1.45]">{employee?.nameTh}</h2>
                  <small className="block text-xs text-text-muted">{employee?.nameEn} · <span className="font-mono">{employee?.code}</span></small>
                </div>
              </div>
              <DeskDl rows={[
                ['ตำแหน่ง', employee?.positionTh || '-'],
                ['ฝ่าย', employee?.divisionTh || '-'],
                ['สถานะ', employee?.statusTh ? <DeskTag tone={TAG_TONES[employee.statusTone]}>{employee.statusTh}</DeskTag> : '-'],
              ]} />
            </DeskPanel>
            {signatureCard}
          </div>
          <div className={deskStack}>
            <DeskPanel aria-label="ข้อมูลติดต่อ">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-5 pb-3 pt-4">
                <h2 className="m-0 text-lg font-bold leading-[1.45]">ข้อมูลติดต่อ</h2>
                <span className="text-xs text-text-muted">การแก้ไขต้องผ่านการอนุมัติของ HR</span>
              </div>
              <table className={deskTable.table}>
                <thead>
                  <tr>
                    <th className={deskTable.th}>ข้อมูล</th>
                    <th className={deskTable.th}>ค่าปัจจุบัน</th>
                    <th className={deskTable.th}>คำขอแก้ไขล่าสุด</th>
                    <th className={deskTable.th} aria-label="การดำเนินการ" />
                  </tr>
                </thead>
                <tbody>
                  {requestableFields.map((field) => {
                    const latest = latestByField(field.fieldKey);
                    const decided = latest && DECIDED_COLORS[latest.status];
                    return (
                      <tr key={field.fieldKey}>
                        <td className={cn(deskTable.td, 'whitespace-nowrap')}><b>{field.fieldLabel}</b></td>
                        <td className={cn(deskTable.td, '[overflow-wrap:anywhere]')}>{field.displayValue ?? field.oldValue}</td>
                        <td className={cn(deskTable.td, '[overflow-wrap:anywhere]')}>
                          {latest ? (
                            <>
                              {/* An approved value is already the current one, so show what it replaced. */}
                              {latest.status === 'approved' ? `ค่าเดิม ${latest.oldValue || '-'}` : `ค่าใหม่ ${latest.newValue}`}
                              <small className={deskTable.small}>
                                {deskDate(latest.requestedAt)}
                                {decided ? <> · <span className={decided}>{requestStatus(latest.status).label}</span></> : null}
                              </small>
                            </>
                          ) : <span className="text-xs text-text-muted">ยังไม่มีคำขอ</span>}
                        </td>
                        <td className={cn(deskTable.td, deskTable.num)}>
                          {pendingKeys.has(field.fieldKey)
                            ? <DeskTag tone="warn">รออนุมัติ</DeskTag>
                            : changeButton(field, 'text-sm')}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {canRequestChange ? (
                <p className="m-0 border-0 border-t border-solid border-border-subtle px-5 py-2.5 text-sm text-text-muted">
                  กด “ขอแก้ไข” เพื่อกรอกค่าใหม่ในหน้าต่างเล็ก โดยไม่ออกจากหน้านี้
                </p>
              ) : null}
            </DeskPanel>
            {taxPanel}
            <DeskPanel title="คำขอแก้ไขของฉัน" meta={pendingCount > 0 ? `${pendingCount} คำขอรออนุมัติ` : null}>
              {profileRequests.length === 0 ? emptyHistory : (
                <table className={deskTable.table}>
                  <thead>
                    <tr>
                      {['ข้อมูลที่ขอแก้', 'ค่าเดิม', 'ค่าใหม่', 'วันที่', 'สถานะ'].map((label) => <th key={label} className={deskTable.th}>{label}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {profileRequests.map((request) => {
                      const status = requestStatus(request.status);
                      return (
                        <tr key={request.id}>
                          <td className={cn(deskTable.td, 'whitespace-nowrap')}><b>{request.fieldLabel}</b></td>
                          <td className={cn(deskTable.td, 'text-text-muted [overflow-wrap:anywhere]')}>{request.oldValue}</td>
                          <td className={cn(deskTable.td, '[overflow-wrap:anywhere]')}>{request.newValue}</td>
                          <td className={cn(deskTable.td, 'whitespace-nowrap')}>{deskDate(request.requestedAt)}</td>
                          <td className={deskTable.td}><DeskTag tone={TAG_TONES[status.tone]}>{status.label}</DeskTag></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </DeskPanel>
          </div>
        </div>
        {modal}
      </div>
    );
  }

  return (
    <PageStack>
      {header}

      <DetailHero compact>
        <Avatar employee={employee} size="lg" />
        <div>
          <h1>{employee?.nameTh}</h1>
          <p>{employee?.nameEn} · <code>{employee?.code}</code></p>
        </div>
        <StatusBadge tone={employee?.statusTone}>{employee?.statusTh}</StatusBadge>
      </DetailHero>

      <Panel title="ข้อมูลติดต่อ">
        <div className="editable-list grid gap-2.5">
          {requestableFields.map((field) => (
            <div
              key={field.fieldKey}
              className="flex items-center justify-between gap-3 min-w-0 py-2.5 border-b border-surface-subtle"
            >
              <Icon name={field.icon} />
              <span className="min-w-0 flex-1">
                <strong>{field.fieldLabel}</strong>
                <small className="block text-[length:var(--text-xs)] font-medium text-text-muted">{field.displayValue ?? field.oldValue}</small>
              </span>
              {changeButton(field)}
            </div>
          ))}
        </div>
      </Panel>

      {taxPanel}

      {signatureCard}

      {historyPanel}

      {modal}
    </PageStack>
  );
}
