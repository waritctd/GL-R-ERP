import { Link } from 'react-router-dom';
import { PhoneKv, PhonePill, PILL_TONE } from '../../components/common/phone.jsx';
import { PhoneHeader } from '../../components/layout/PhoneShell.jsx';
import { formatThaiDate } from '../../utils/format.js';
import { pricingRequestCustomerName, pricingRequestRecipientLabel } from './pricingRequestMeta.js';

/** Phone head of the pricing workspaces (H45 / H46): code in the bar, customer large, the job line, and the
 * terms Sales set behind one tap. */
export function PricingPhoneHeader({ testId, summary, status, jobPath, peopleLine, extraTerms, actions }) {
  const terms = [
    ['เงื่อนไขการชำระเงิน', summary.paymentTermMode === 'CREDIT' ? `เครดิต ${summary.creditDays ?? '—'} วัน`
      : summary.paymentTermMode === 'ON_DELIVERY' ? 'ชำระเมื่อส่งมอบ' : '—'],
    ['ยืนราคา', summary.validityDays != null ? `${summary.validityDays} วัน` : '—'],
    ['หน่วยงาน / รหัสผู้ออกแบบ', summary.unitCode || '—'],
    ['ไม่เติม "คุณ" หน้าชื่อผู้รับ', summary.omitContactHonorific ? 'ใช่' : 'ไม่ใช่'],
    ...(summary.projectName ? [['โครงการ', summary.projectName]] : []),
    ...(extraTerms ?? []),
  ];
  return (
    <header data-testid={testId} className="grid gap-1.5">
      <PhoneHeader title={<span className="font-mono">{summary.requestCode}</span>} back={{ to: '/pricing-requests', label: 'คิวขอราคา' }} />
      <h2 className="m-0 text-2xl font-extrabold">{pricingRequestCustomerName(summary) ?? '-'}</h2>
      <div><PhonePill tone={PILL_TONE[status.tone]}>{status.label}</PhonePill></div>
      <p className="m-0 text-sm text-text-muted">
        งาน {jobPath == null ? 'ยังไม่ระบุงาน' : <Link to={jobPath} className="font-bold text-link">{summary.ticketCode}</Link>}
        {` · ${pricingRequestRecipientLabel(summary.recipientType)}${summary.recipientLabel ? ` · ${summary.recipientLabel}` : ''} ${summary.requiredDate ? ` · ต้องการภายใน ${formatThaiDate(summary.requiredDate)}` : ''}`}
      </p>
      {peopleLine ? <p className="m-0 text-sm text-text-muted">{peopleLine}</p> : null}
      <details>
        <summary className="flex min-h-11 cursor-pointer items-center text-phone-md font-bold text-link">เงื่อนไขจากฝ่ายขาย</summary>
        <div className="grid gap-1.5">{terms.map(([label, value]) => <PhoneKv key={label} label={label}>{value}</PhoneKv>)}</div>
      </details>
      {/* The phone bar above already goes back; drop the page's own กลับ here only. */}
      <div className="grid gap-2 empty:hidden [&>[data-back]]:hidden">{actions}</div>
    </header>
  );
}
