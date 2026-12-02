import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { PHONE_BTN, PHONE_PAD, PILL_TONE, PhoneCard, PhoneKv, PhoneOption, PhonePill, PhoneRow, PhoneSection } from '../../components/common/phone.jsx';
import { PhoneActionBar, PhoneHeader, PhoneLargeTitle } from '../../components/layout/PhoneShell.jsx';
import { formatMoney, formatShortDate } from '../../utils/format.js';
import { SHORT_TITLES } from './taxAllowanceDeskLabels.js';
import { capMapFrom, fieldCapCaption } from './taxAllowanceCaps.js';
import { AUTO_GRANTED_ROWS, LOR_YOR_01_SECTIONS, declaredAllowanceTotalFromValues, sectionDeclaredTotal } from './taxAllowanceSchema.js';

// Phone (≤720px) pieces of the ล.ย.01 page: M98 (summary-first) and M99 (form). The form itself stays in
// TaxAllowanceForm; this file holds the read-only summary and the controls the sheet draws differently.

/** A radio group drawn as option cards (M99 ข้อ 1–2). `columns` 2 puts short choices side by side. */
export function PhoneRadioGroup({ legend, options, value, onChange, columns = 1, disabled }) {
  return (
    <div role="radiogroup" aria-label={legend} className="grid gap-2">
      <span className="text-sm font-semibold text-text-secondary">{legend}</span>
      <div className={columns === 2 ? 'grid grid-cols-2 gap-2' : 'grid gap-2'}>
        {options.map((option) => (
          <PhoneOption key={option.value} disabled={disabled} selected={String(value ?? '') === String(option.value)} title={option.label} onSelect={() => onChange(option.value)} />
        ))}
      </div>
    </div>
  );
}

/** M98: what was filed. `values` are the declaration's own values; nothing here is editable. */
export function TaxAllowanceSummaryPhone({
  statusInfo, statusExplanation, taxYearLabel, yearSelect, current, values, statusAction, onDownload, downloading, evidence, onStartEdit, startEditLabel, caps,
}) {
  const capByCategory = capMapFrom(caps);
  // A caption only where the section has one cap category; the amounts come from the server's cap catalogue.
  const sectionCaption = (section) => {
    const categories = [...new Set(section.fields.map((field) => field.capCategory).filter(Boolean))];
    return categories.length === 1 ? fieldCapCaption(capByCategory.get(categories[0])) : null;
  };
  const attachmentsQuery = useQuery({
    queryKey: queryKeys.taxAllowanceAttachments(current?.declarationId),
    queryFn: () => api.payroll.listTaxAllowanceAttachments(current.declarationId).then((response) => response.items || []),
    enabled: current?.declarationId != null,
  });
  const files = (attachmentsQuery.data ?? []).filter((item) => !item.deletedAt).length;
  const rows = LOR_YOR_01_SECTIONS
    .filter((section) => section.no && section.fields.length > 0)
    .map((section) => ({ section, total: sectionDeclaredTotal(section, values) }))
    .filter((row) => row.total > 0);
  return (
    <>
      <PhoneHeader title="ค่าลดหย่อนภาษี" back={{ to: '/', label: 'หน้าหลัก' }} />
      <PhoneLargeTitle title="แบบ ล.ย.01" subtitle="แจ้งรายการเพื่อการหักลดหย่อนภาษี พร้อมแนบสำเนาหลักฐานแสดงสิทธิ" />
      <div className="grid gap-1.5">
        <label htmlFor="tax-allowance-year" className="text-sm font-bold text-text">ปีภาษี</label>
        {yearSelect}
      </div>
      <PhoneSection title="สถานะ">
        <PhoneCard className={PHONE_PAD}>
          <div className="flex items-center justify-between gap-3">
            <PhonePill tone={PILL_TONE[statusInfo.tone]}>{statusInfo.label}</PhonePill>
            <span className="text-sm text-text-muted">{taxYearLabel}</span>
          </div>
          {statusInfo.key === 'REJECTED' && statusInfo.note ? <p className="m-0 font-bold text-danger-dark">เหตุผลที่ปฏิเสธ: {statusInfo.note}</p> : null}
          {statusExplanation ? <p className="m-0 text-sm text-text-muted">{statusExplanation}</p> : null}
          {statusAction && statusAction.variant === 'danger' ? (
            <Button type="button" variant="danger" className={PHONE_BTN} onClick={statusAction.onClick}>{statusAction.label}</Button>
          ) : null}
        </PhoneCard>
      </PhoneSection>
      {current ? (
        <>
          <PhoneSection title="สรุปที่ประกาศไว้">
            <PhoneCard className={PHONE_PAD}>
              <PhoneKv label="ค่าลดหย่อนที่ประกาศ">{formatMoney(declaredAllowanceTotalFromValues(values))}</PhoneKv>
              <PhoneKv label="หลักฐานที่แนบ">{files} ไฟล์</PhoneKv>
              <PhoneKv label="หมดอายุ">{current.expiresOn ? formatShortDate(current.expiresOn) : '-'}</PhoneKv>
            </PhoneCard>
          </PhoneSection>
          <PhoneSection title="รายการที่ยื่นไว้" meta="ยื่นไว้ · เพดาน">
            <PhoneCard>
              {AUTO_GRANTED_ROWS.map((row) => {
                const cap = capByCategory.get(row.capCategory);
                return (
                  <PhoneRow key={row.key} title={row.label} lines={['หักให้อัตโนมัติ']}
                    trailing={cap?.ownCap != null ? <b className="flex-none text-lg tabular-nums">{formatMoney(cap.ownCap)}</b> : null} />
                );
              })}
              {rows.length === 0 ? <PhoneRow title="ไม่ได้ประกาศรายการใด" /> : rows.map(({ section, total }) => (
                <PhoneRow key={section.key} title={SHORT_TITLES[section.key] ?? section.title} lines={[sectionCaption(section)]}
                  trailing={<b className="flex-none text-lg tabular-nums">{formatMoney(total)}</b>} />
              ))}
            </PhoneCard>
          </PhoneSection>
          {evidence}
          {onDownload ? (
            <PhoneSection title="การดำเนินการ">
              <Button type="button" variant="secondary" className={PHONE_BTN} loading={downloading} disabled={downloading} onClick={onDownload}>ดาวน์โหลดแบบ ล.ย.01 ที่ยื่นไว้</Button>
              <p className="m-0 px-1 text-sm text-text-muted">ไฟล์ PDF ของแบบแจ้งฉบับที่ยื่นไว้ สำหรับเก็บไว้เป็นหลักฐาน</p>
            </PhoneSection>
          ) : null}
        </>
      ) : null}
      {onStartEdit ? (
        <PhoneActionBar><Button type="button" variant="primary" className={PHONE_BTN} onClick={onStartEdit}>{startEditLabel}</Button></PhoneActionBar>
      ) : null}
    </>
  );
}
