import { useMemo, useState } from 'react';
import { Avatar } from '../../components/common/Avatar.jsx';
import { Button } from '../../components/common/Button.jsx';
import { EmptyState } from '../../components/common/EmptyState.jsx';
import { DetailHero } from '../../components/common/FieldList.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { Panel, PageStack } from '../../components/common/Layout.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { useIsDesktop } from '../../hooks/useIsMobile.js';
import { formatAddress, formatShortDate, requestStatus } from '../../utils/format.js';
import { TaxAllowanceSummaryPanel } from '../taxAllowance/TaxAllowanceSummaryPanel.jsx';
import { ChangeRequestModal } from './ChangeRequestModal.jsx';
import { SignatureCard } from './SignatureCard.jsx';

// Quotation v2's approver signature card: "self, ceo, or admin capability" may WRITE it, but this card only
// ever renders for the user's OWN profile, so the narrower "self" half of that gate is all this needs.
const SIGNATURE_CARD_ROLES = new Set(['ceo', 'sales_manager', 'sales']);

const MY_REQUESTS_TABLE_GRID = 'grid-cols-[minmax(0,1.2fr)_minmax(0,2fr)_minmax(0,2fr)_minmax(0,0.9fr)_minmax(0,1fr)] nav-drawer:min-w-[900px] reflow-cards';
// Desktop only, so it needs no reflow classes.
const CONTACT_TABLE_GRID = 'grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_minmax(0,1.6fr)_minmax(0,0.8fr)] [overflow-wrap:anywhere] [&>span]:whitespace-normal';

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

  function changeButton(field) {
    return canRequestChange ? (
      <Button
        type="button"
        variant="secondary"
        onClick={() => setRequestField(field)}
        disabled={pendingKeys.has(field.fieldKey)}
      >
        {pendingKeys.has(field.fieldKey) ? 'รออนุมัติ' : 'ขอแก้ไข'}
      </Button>
    ) : null;
  }

  // Newest request per field; the full history stays in its own table below.
  function latestRequestCell(fieldKey) {
    const latest = profileRequests
      .filter((request) => request.fieldKey === fieldKey)
      .reduce((a, b) => (!a || b.requestedAt > a.requestedAt ? b : a), null);
    if (!latest) return <span className="text-text-muted">ยังไม่มีคำขอ</span>;
    const status = requestStatus(latest.status);
    return (
      <span className="grid justify-items-start gap-1">
        <span>ค่าใหม่ {latest.newValue}</span>
        <small className="text-text-muted">{formatShortDate(latest.requestedAt)}</small>
        <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
      </span>
    );
  }

  const header = <PageHeader title="ข้อมูลของฉัน" subtitle={`${employee?.positionTh || ''} · ${employee?.divisionTh || ''}`} />;
  const taxPanel = <TaxAllowanceSummaryPanel summary={taxAllowanceSummary} />;
  const signatureCard = SIGNATURE_CARD_ROLES.has(user.role) ? <SignatureCard user={user} /> : null;
  const modal = requestField ? <ChangeRequestModal requestField={requestField} onClose={() => setRequestField(null)} onSubmit={submitRequest} /> : null;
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
        <EmptyState
          icon="clipboard"
          title="ยังไม่มีคำขอแก้ไข"
          description={canRequestChange ? 'กด "ขอแก้ไข" ที่ข้อมูลติดต่อด้านบนเพื่อส่งคำขอ' : undefined}
        />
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
      <PageStack>
        {header}
        <div className="grid grid-cols-[300px_minmax(0,1fr)] items-start gap-[18px]">
          <PageStack>
            <Panel flush aria-label="พนักงาน">
              <div className="flex items-center gap-3.5 px-5 py-[18px]">
                <Avatar employee={employee} size="lg" />
                <div className="min-w-0 break-words">
                  <h2 className="m-0 text-lg">{employee?.nameTh}</h2>
                  <small className="block text-text-muted">{employee?.nameEn} · <code>{employee?.code}</code></small>
                </div>
              </div>
              <dl className="m-0 [&>div]:border-t [&>div]:border-border-subtle [&>div]:px-5 [&>div]:py-2.5 [&_dt]:text-xs [&_dt]:text-text-muted [&_dd]:m-0 [&_dd]:font-bold">
                <div><dt>ตำแหน่ง</dt><dd>{employee?.positionTh || '-'}</dd></div>
                <div><dt>ฝ่าย</dt><dd>{employee?.divisionTh || '-'}</dd></div>
                <div><dt>สถานะ</dt><dd><StatusBadge tone={employee?.statusTone}>{employee?.statusTh}</StatusBadge></dd></div>
              </dl>
            </Panel>
            {signatureCard}
          </PageStack>
          <PageStack>
            <Panel flush title="ข้อมูลติดต่อ">
              <div className={`${CONTACT_TABLE_GRID} table-head`}>
                <span>ข้อมูล</span>
                <span>ค่าปัจจุบัน</span>
                <span>คำขอแก้ไขล่าสุด</span>
                <span />
              </div>
              {requestableFields.map((field) => (
                <div className={`${CONTACT_TABLE_GRID} data-row`} key={field.fieldKey}>
                  <strong>{field.fieldLabel}</strong>
                  <span>{field.displayValue ?? field.oldValue}</span>
                  {latestRequestCell(field.fieldKey)}
                  <span className="justify-self-end">{changeButton(field)}</span>
                </div>
              ))}
            </Panel>
            {taxPanel}
            {historyPanel}
          </PageStack>
        </div>
        {modal}
      </PageStack>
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
