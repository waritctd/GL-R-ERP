import { useEffect, useState } from 'react';
import { DeskPanel, DeskTag, deskBody, deskCols, deskFoot, deskStack, deskTable } from '../../components/common/desk.jsx';
import { formatMoney } from '../../utils/format.js';
import { cn } from '../../utils/cn.js';
import { TaxAllowanceEvidenceSummary, useEvidenceFiles } from './TaxAllowanceEvidenceSummary.jsx';
import { ACCEPT, bytesToLabel } from './TaxAllowanceEvidencePanel.jsx';
import { fieldCapCaption } from './taxAllowanceCaps.js';
import { SHORT_TITLES } from './taxAllowanceDeskLabels.js';
import {
  ALLOWANCE_MONEY_KEYS,
  AUTO_GRANTED_ROWS,
  LOR_YOR_01_ADDRESS_KEYS,
  LOR_YOR_01_SECTIONS,
  MARITAL_STATE_OPTIONS,
  SIGNED_FORM_EVIDENCE_KEY,
  SPOUSAL_STATUS_OPTIONS,
  declaredAllowanceTotalFromValues,
  readFieldValue,
  sectionDeclaredTotal,
  sectionHasValue,
} from './taxAllowanceSchema.js';

// The desktop (>=1041px) arrangement of แบบ ล.ย.01: section list / form / total, files, sign-off. Every
// control stays MOUNTED (folding is CSS `hidden` only), so each is registered once and never loses its value.

const TABLE_SECTIONS = LOR_YOR_01_SECTIONS.slice(LOR_YOR_01_SECTIONS.findIndex((s) => s.key === 'item4'));
/** Rows on show before the employee has declared anything. */
const DEFAULT_ROWS = ['item4', 'item7', 'item8', 'item13'];
const OFF_FORM_MONEY_KEYS = ALLOWANCE_MONEY_KEYS.filter(
  (key) => !LOR_YOR_01_SECTIONS.some((section) => section.fields.some((field) => field.key === key)),
);
const ADDRESS_PREFIX = { houseNo: '', building: 'อาคาร', roomNo: 'ห้อง ', floor: 'ชั้น ', village: '', moo: 'หมู่ ', soi: '', junction: 'แยก', road: '', subDistrict: '', district: '', province: '', postalCode: '' };
const ADDRESS_ORDER = ['houseNo', ...LOR_YOR_01_ADDRESS_KEYS.filter((key) => key !== 'houseNo')];

const NAV_RAIL = 'sticky top-[calc(var(--app-topbar-h)+12px)] max-h-[calc(100vh-var(--app-topbar-h)-24px)] min-w-0 overflow-y-auto';
const INPUT = 'h-10 min-h-10 w-full rounded-md border-[1.5px] border-solid border-border-input bg-surface px-3 text-md text-text';
const LABEL = 'text-sm font-bold leading-[1.45] text-text-secondary';
const HINT = 'm-0 text-xs text-text-muted';
const LINK = 'cursor-pointer border-0 bg-transparent p-0 text-xs font-bold text-link';
const BTN = 'inline-flex min-h-[38px] cursor-pointer items-center justify-center whitespace-nowrap rounded-md border-[1.5px] border-solid px-[13px] text-sm font-bold disabled:cursor-not-allowed disabled:opacity-60';
const BTN_SEC = cn(BTN, 'border-border-input bg-surface text-icon-muted');
const BTN_PRI = cn(BTN, 'border-primary bg-primary text-surface');
const TABLE_PANEL = '[&>div:first-child]:pb-3';

const fieldId = (key) => `ta-${key.replace(/\./g, '-')}`;
const errorFor = (errors, key) => (key.includes('.') ? errors.lorYor01?.[key.split('.')[1]] : errors[key])?.message;

function ErrorText({ id, children }) {
  return children ? <span id={id} role="alert" className="block text-xs font-bold text-danger">{children}</span> : null;
}

export function TaxAllowanceDesk({
  register, errors, values, focusRequest, capMap, readOnly,
  lawReferences, filedFormBlock,
  generatingPdf, onGeneratePdf,
  submitting, submitLabel, canSubmit, signedFormAttached,
  evidenceMode, evidenceDeclarationId, stagedEvidenceBySection, onStageEvidence, onUnstageEvidence, showToast,
}) {
  const [activeSection, setActiveSection] = useState('identity');
  const [revealed, setRevealed] = useState({});
  const [open, setOpen] = useState({});
  const [addressOpen, setAddressOpen] = useState(false);
  const [spouseOpen, setSpouseOpen] = useState(false);
  const [jump, setJump] = useState(null);
  const evidence = useEvidenceFiles({
    mode: evidenceMode,
    declarationId: evidenceDeclarationId,
    staged: stagedEvidenceBySection,
    onStage: onStageEvidence,
    onUnstage: onUnstageEvidence,
    showToast,
  });
  const detail = values.lorYor01 || {};

  useEffect(() => {
    if (!jump) return;
    const target = document.getElementById(`ta-jump-${jump.key}`);
    target?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    target?.focus({ preventScroll: true });
  }, [jump]);

  // A blocked submit or PDF: the offending row is unfolded by the same render that carries the error, so focus
  // the first invalid control once it is on screen.
  useEffect(() => {
    if (!focusRequest) return;
    const invalid = document.querySelector('[data-ta-desk] [aria-invalid="true"]');
    invalid?.scrollIntoView?.({ block: 'center' });
    invalid?.focus();
  }, [focusRequest]);

  const caption = (field) => (field.capCategory && capMap.get(field.capCategory)
    ? fieldCapCaption(capMap.get(field.capCategory)) : null);
  const aria = (key) => (errorFor(errors, key)
    ? { 'aria-invalid': true, 'aria-describedby': `${fieldId(key)}-error` } : {});
  const hasError = (section) => section.fields.some((field) => errorFor(errors, field.key));

  const countInput = (field, label, className) => (
    <>
      <input id={fieldId(field.key)} aria-label={label} type="number" inputMode="numeric" min="0"
        max={field.max ?? 9} step="1" disabled={readOnly} {...aria(field.key)}
        className={cn(INPUT, 'text-right tabular-nums', className)} {...register(field.key)} />
      <ErrorText id={`${fieldId(field.key)}-error`}>{errorFor(errors, field.key)}</ErrorText>
    </>
  );

  /** A number box that reads as money (or "ไม่ได้ประกาศ") until it is focused. */
  const moneyInput = (field, label, width = 'w-[150px]') => {
    const amount = Number(readFieldValue(values, field.key) || 0);
    const error = errorFor(errors, field.key);
    return (
      <span className={cn('inline-block max-w-full text-right align-top', width)}>
        <span className="relative block">
          <input id={fieldId(field.key)} aria-label={label} type="number" inputMode="decimal" min="0" step="0.01"
            disabled={readOnly} {...aria(field.key)}
            className={cn(INPUT, 'peer text-right tabular-nums', !error && 'text-transparent focus:text-text')}
            {...register(field.key)} />
          {error ? null : (
            <span aria-hidden="true"
              className={cn('pointer-events-none absolute inset-0 flex items-center justify-end px-3 text-md tabular-nums peer-focus:hidden', amount > 0 ? 'text-text' : 'text-text-muted')}>
              {amount > 0 ? formatMoney(amount) : 'ไม่ได้ประกาศ'}
            </span>
          )}
        </span>
        <ErrorText id={`${fieldId(field.key)}-error`}>{error}</ErrorText>
      </span>
    );
  };

  const textInput = (key) => <input id={fieldId(key)} type="text" disabled={readOnly} className={INPUT} {...register(key)} />;

  // ---- identity -------------------------------------------------------------------------------------------
  const postalError = errors.lorYor01?.address?.postalCode?.message;
  const showAddress = addressOpen || Boolean(postalError);
  const addressLine = ADDRESS_ORDER
    .map((key) => (detail.address?.[key] ? `${ADDRESS_PREFIX[key]}${detail.address[key]}` : ''))
    .filter(Boolean).join(' ');
  const identityComplete = [detail.taxpayerId, detail.firstNameTh, detail.lastNameTh,
    ...['houseNo', 'subDistrict', 'district', 'province', 'postalCode'].map((key) => detail.address?.[key])]
    .every((value) => String(value ?? '').trim() !== '');
  const taxIdError = errors.lorYor01?.taxpayerId?.message;
  const ADDRESS_LABELS = { building: 'อาคาร', roomNo: 'ห้องเลขที่', floor: 'ชั้นที่', village: 'หมู่บ้าน', houseNo: 'เลขที่', moo: 'หมู่ที่', soi: 'ตรอก/ซอย', junction: 'แยก', road: 'ถนน', subDistrict: 'ตำบล/แขวง', district: 'อำเภอ/เขต', province: 'จังหวัด', postalCode: 'รหัสไปรษณีย์' };

  const identityPanel = (
    <DeskPanel title="ข้อมูลผู้มีเงินได้" id="ta-jump-identity" tabIndex={-1}
      meta={readOnly ? 'ข้อมูลตามแบบแจ้งฉบับนี้' : 'กรอกให้อัตโนมัติจากทะเบียนพนักงาน แก้ไขได้'}>
      <div className={deskBody}>
        <div className="grid grid-cols-3 gap-x-[18px] gap-y-3.5">
          <div className="grid min-w-0 content-start gap-[5px]">
            <label htmlFor="ta-taxpayer-id" className={LABEL}>เลขประจำตัวผู้เสียภาษีอากร 13 หลัก</label>
            <input id="ta-taxpayer-id" type="text" inputMode="numeric" maxLength={13} disabled={readOnly}
              className={INPUT} {...(taxIdError ? { 'aria-invalid': true, 'aria-describedby': 'ta-taxpayer-id-error' } : {})}
              {...register('lorYor01.taxpayerId')} />
            <ErrorText id="ta-taxpayer-id-error">{taxIdError}</ErrorText>
          </div>
          <div className="grid min-w-0 content-start gap-[5px]">
            <label htmlFor="ta-first-name" className={LABEL}>ผู้มีเงินได้ชื่อ</label>
            <input id="ta-first-name" type="text" disabled={readOnly} className={INPUT} {...register('lorYor01.firstNameTh')} />
          </div>
          <div className="grid min-w-0 content-start gap-[5px]">
            <label htmlFor="ta-last-name" className={LABEL}>ชื่อสกุล</label>
            <input id="ta-last-name" type="text" disabled={readOnly} className={INPUT} {...register('lorYor01.lastNameTh')} />
          </div>
          <div className="col-span-3 grid gap-[5px]">
            <span className={LABEL}>ที่อยู่</span>
            <button type="button" aria-expanded={showAddress} aria-controls="ta-address-fields"
              onClick={() => setAddressOpen(!showAddress)}
              className="flex min-h-10 w-full cursor-pointer items-center justify-between gap-3 rounded-md border-[1.5px] border-solid border-border-input bg-surface px-3 py-1.5 text-left text-md text-text">
              <span className="min-w-0">{addressLine || 'ยังไม่ได้กรอกที่อยู่'}</span>
              <span aria-hidden="true" className="shrink-0 text-xs text-text-muted">{showAddress ? '▴' : '▾'}</span>
              <span className="sr-only">{showAddress ? 'ซ่อนช่องที่อยู่' : 'แสดงช่องที่อยู่'}</span>
            </button>
          </div>
          <div id="ta-address-fields" className={cn('col-span-3 grid-cols-3 gap-x-[18px] gap-y-3.5', showAddress ? 'grid' : 'hidden')}>
            {LOR_YOR_01_ADDRESS_KEYS.map((key) => (
              <div key={key} className="grid min-w-0 content-start gap-[5px]">
                <label htmlFor={`ta-addr-${key}`} className={LABEL}>{ADDRESS_LABELS[key]}</label>
                <input id={`ta-addr-${key}`} type="text" disabled={readOnly} className={INPUT}
                  maxLength={key === 'postalCode' ? 5 : undefined}
                  {...(key === 'postalCode' && postalError ? { 'aria-invalid': true, 'aria-describedby': 'ta-addr-postalCode-error' } : {})}
                  {...register(`lorYor01.address.${key}`)} />
                {key === 'postalCode' ? <ErrorText id="ta-addr-postalCode-error">{postalError}</ErrorText> : null}
              </div>
            ))}
            <p className={cn(HINT, 'col-span-3')}>จะบันทึกกลับเข้าทะเบียนพนักงานก็ต่อเมื่อฝ่ายบุคคลอนุมัติแล้วเท่านั้น</p>
          </div>
          <div className="col-span-2 grid min-w-0 content-start gap-[5px]">
            <label htmlFor="ta-document-reference" className={LABEL}>เลขที่เอกสารอ้างอิง (ถ้ามี)</label>
            <input id="ta-document-reference" type="text" disabled={readOnly} className={INPUT}
              placeholder="เช่น เลขที่ ล.ย.01 กระดาษ" {...register('documentReference')} />
          </div>
        </div>
      </div>
    </DeskPanel>
  );

  // ---- ข้อ 1–2 ----------------------------------------------------------------------------------------------
  const choices = (name, options, legend, columns) => (
    <fieldset className="m-0 grid min-w-0 gap-[5px] border-0 p-0">
      <legend className={cn(LABEL, 'mb-[5px] p-0')}>{legend}</legend>
      <div className={cn('grid gap-2', columns)}>
        {options.map((option) => (
          <label key={option.value}
            className="m-0 grid cursor-pointer content-start rounded-md border-[1.5px] border-solid border-border-input bg-surface px-3 py-2.5 text-md font-bold text-text has-[:checked]:border-primary has-[:checked]:bg-primary-bg has-[:focus-visible]:shadow-[var(--shadow-focus-ring)]">
            <input type="radio" value={option.value} disabled={readOnly} className="sr-only" {...register(name)} />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
  // Shown for สมรส, whenever either answer already exists, or on request: a divorce or death during the year can
  // leave ข้อ 1 on another box.
  const showSpouse = spouseOpen || detail.maritalState === 'MARRIED' || Boolean(detail.spousalStatus)
    || (detail.spouseHasIncome !== '' && detail.spouseHasIncome != null);
  const statusPanel = (
    <DeskPanel title="ข้อ 1–2 · สถานภาพ" id="ta-jump-status" tabIndex={-1}>
      <div className={deskBody}>
        {choices('lorYor01.maritalState', MARITAL_STATE_OPTIONS, 'ข้อ 1 · สถานภาพ', 'grid-cols-4')}
        <div className={showSpouse ? 'grid gap-3.5' : 'hidden'} onFocus={() => setSpouseOpen(true)}>
          {choices('lorYor01.spousalStatus', SPOUSAL_STATUS_OPTIONS, 'ข้อ 1 · สถานภาพการสมรส', 'grid-cols-2')}
          {choices('lorYor01.spouseHasIncome', [{ value: 'true', label: 'มีเงินได้' }, { value: 'false', label: 'ไม่มีเงินได้' }],
            'ข้อ 2 · สถานะการมีเงินได้ของคู่สมรส', 'grid-cols-2')}
          <p className={HINT}>แบบ ล.ย.01 ถามเฉพาะสถานภาพ ไม่มีช่องจำนวนเงินค่าลดหย่อนคู่สมรส — ฝ่ายบุคคลจะเป็นผู้กำหนดจำนวนเงินตอนตรวจสอบ</p>
        </div>
        {showSpouse ? null : (
          <span className={HINT}>
            เมื่อเลือก “สมรส” จะมีช่องสถานภาพการสมรส และข้อ 2 · สถานะการมีเงินได้ของคู่สมรส (มีเงินได้ / ไม่มีเงินได้){' '}
            <button type="button" className={LINK} onClick={() => setSpouseOpen(true)}>แสดงช่องเหล่านี้</button>
          </span>
        )}
        {AUTO_GRANTED_ROWS.map((row) => (
          <span key={row.key} className={HINT}>
            หักให้อัตโนมัติ: {[row.label, caption(row), row.note].filter(Boolean).join(' · ')}
          </span>
        ))}
      </div>
    </DeskPanel>
  );

  // ---- ข้อ 3 -----------------------------------------------------------------------------------------------
  const item3 = LOR_YOR_01_SECTIONS.find((section) => section.key === 'item3');
  const byKey = Object.fromEntries(item3.fields.map((field) => [field.key, field]));
  const childRows = [
    { count: byKey.childCount, money: byKey.childAllowance, label: 'บุตร คนละ 30,000 บาท', note: 'มีสิทธินำมาหักลดหย่อน' },
    { count: byKey.childCountDouble, money: byKey['lorYor01.childExtraAllowance'], label: 'บุตรตั้งแต่คนที่สองที่เกิดในหรือหลัง พ.ศ. 2561 คนละ 60,000 บาท' },
  ];
  const childrenPanel = (
    <DeskPanel title="ข้อ 3 · บุตร" meta="จำนวนบุตรรวม ไม่เกิน 9 คน" className={TABLE_PANEL} id="ta-jump-item3" tabIndex={-1}>
      <table className={deskTable.table}>
        <thead>
          <tr>
            <th className={deskTable.th}>รายการ</th>
            <th className={cn(deskTable.th, 'text-right')}>จำนวน (คน)</th>
            <th className={cn(deskTable.th, 'text-right')}>จำนวนเงิน</th>
          </tr>
        </thead>
        <tbody>
          {childRows.map((row) => (
            <tr key={row.count.key}>
              <td className={cn(deskTable.td, '[tr:last-child>&]:border-b')}>
                {row.label}
                <small className={deskTable.small}>{[row.note, caption(row.money)].filter(Boolean).join(' · ')}</small>
              </td>
              <td className={cn(deskTable.td, deskTable.num, 'w-[108px] [tr:last-child>&]:border-b')}>
                <span className="inline-block w-[84px]">{countInput(row.count, row.count.label)}</span>
              </td>
              <td className={cn(deskTable.td, deskTable.num, 'w-[1%] [tr:last-child>&]:border-b')}>
                {moneyInput(row.money, row.money.label, 'w-[112px]')}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td className={deskTable.foot}>รวมข้อ 3</td>
            <td className={cn(deskTable.foot, deskTable.num)}>
              <span className="inline-block w-[84px]">
                {countInput(byKey['lorYor01.childrenTotal'], byKey['lorYor01.childrenTotal'].label)}
              </span>
            </td>
            <td className={cn(deskTable.foot, deskTable.num)}>{formatMoney(sectionDeclaredTotal(item3, values))}</td>
          </tr>
        </tfoot>
      </table>
    </DeskPanel>
  );

  // ---- ข้อ 4–15 --------------------------------------------------------------------------------------------
  const rowShown = (section) => DEFAULT_ROWS.includes(section.key) || revealed[section.key]
    || sectionHasValue(section, values) || hasError(section);
  const shownCount = TABLE_SECTIONS.filter(rowShown).length;
  const allShown = TABLE_SECTIONS.every((section) => revealed[section.key]);

  const tableRows = TABLE_SECTIONS.map((section) => {
    const primary = section.fields.find((field) => field.kind === 'money');
    const extras = section.fields.filter((field) => field !== primary);
    const checks = extras.filter((field) => field.kind === 'checkbox');
    const others = extras.filter((field) => field.kind !== 'checkbox');
    const extraHasValue = extras.length > 0 && sectionHasValue({ fields: extras }, values);
    const expanded = extras.length > 0
      && ((open[section.key] ?? extraHasValue) || extras.some((field) => errorFor(errors, field.key)));
    const shown = rowShown(section);
    const keep = () => {
      setRevealed((prev) => (prev[section.key] ? prev : { ...prev, [section.key]: true }));
    };
    // A row with extra fields gives its one spare line to the toggle; its caption moves into the unfolded row.
    const primaryCaption = primary ? caption(primary) : null;
    const notes = [!extras.length && primaryCaption, primary?.hint, section.note].filter(Boolean);
    const td = cn(deskTable.td, '[tr:last-child>&]:border-b');
    return [
      <tr key={section.key} id={`ta-jump-${section.key}`} tabIndex={-1} onFocus={keep}
        className={cn('scroll-mt-[calc(var(--app-topbar-h)+12px)]', !shown && 'hidden')}>
        <td className={cn(td, 'w-[68px]', expanded && 'border-b-0')}>{section.no}</td>
        <td className={cn(td, expanded && 'border-b-0')}>
          {section.title}
          {notes.map((note) => <small key={note} className={deskTable.small}>{note}</small>)}
          {extras.length ? (
            <button type="button" aria-expanded={expanded} className={cn(LINK, 'block')}
              onClick={() => setOpen((prev) => ({ ...prev, [section.key]: !expanded }))}>
              {expanded ? 'ซ่อนช่องเพิ่มเติม' : `ช่องเพิ่มเติมอีก ${extras.length} ช่อง`}
              <span className="sr-only"> ข้อ {section.no}</span>
            </button>
          ) : null}
        </td>
        <td className={cn(td, deskTable.num, expanded && 'border-b-0')}>
          {primary ? moneyInput(primary, `ข้อ ${section.no} ${primary.label}`) : (
            <DeskTag>{section.kind === 'derived' ? 'หักให้อัตโนมัติ' : 'ไม่ต้องกรอก'}</DeskTag>
          )}
        </td>
      </tr>,
      extras.length ? (
        <tr key={`${section.key}-more`} className={shown && expanded ? undefined : 'hidden'}
          onFocus={() => { keep(); setOpen((prev) => (prev[section.key] ? prev : { ...prev, [section.key]: true })); }}>
          <td className={td} />
          <td className={td} colSpan={2}>
            <div className="grid gap-2.5">
              {primary ? (
                <span className={HINT}>{[`จำนวนเงินในแถวบน: ${primary.label}`, primaryCaption].filter(Boolean).join(' · ')}</span>
              ) : null}
              {checks.length ? (
                <div className="grid grid-cols-2 gap-2">
                  {checks.map((field) => (
                    <label key={field.key} className="m-0 flex items-center gap-2 text-sm font-normal text-text">
                      <input id={fieldId(field.key)} type="checkbox" disabled={readOnly} {...register(field.key)} />
                      {field.label}
                    </label>
                  ))}
                </div>
              ) : null}
              {others.map((field) => (
                <div key={field.key} className="flex items-start justify-between gap-3">
                  <label htmlFor={fieldId(field.key)} className="m-0 text-sm font-normal text-text">
                    {field.label}
                    {caption(field) && caption(field) !== primaryCaption
                      ? <small className={deskTable.small}>{caption(field)}</small> : null}
                  </label>
                  {field.kind === 'money' ? moneyInput(field) : (
                    <span className={field.kind === 'count' ? 'w-[150px] text-right' : 'w-[260px]'}>
                      {field.kind === 'count' ? countInput(field) : textInput(field.key)}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </td>
        </tr>
      ) : null,
    ];
  });

  const itemsPanel = (
    <DeskPanel title="ข้อ 4–15" meta="กรอกเฉพาะข้อที่มีสิทธิ ช่องว่างคือไม่ได้ประกาศ" className={TABLE_PANEL}>
      <table className={deskTable.table}>
        <thead>
          <tr>
            <th className={deskTable.th}>ข้อ</th>
            <th className={deskTable.th}>รายการ</th>
            <th className={cn(deskTable.th, 'text-right')}>จำนวนเงิน</th>
          </tr>
        </thead>
        <tbody>{tableRows}</tbody>
      </table>
      <div className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm text-text-muted">
        <span>แสดง {shownCount} จาก {TABLE_SECTIONS.length} ข้อ{shownCount < TABLE_SECTIONS.length ? ' · ข้อที่เหลือเลือกได้จากรายการทางซ้าย' : ''}</span>
        <button type="button" className={cn(LINK, 'text-sm')}
          onClick={() => setRevealed(allShown ? {} : Object.fromEntries(TABLE_SECTIONS.map((s) => [s.key, true])))}>
          {allShown ? 'แสดงเฉพาะข้อหลัก' : 'แสดงทุกข้อ'}
        </button>
      </div>
    </DeskPanel>
  );

  // ---- section list ---------------------------------------------------------------------------------------
  const navValue = (section) => {
    if (section.kind === 'identity') return identityComplete ? 'ครบ' : 'ยังไม่ครบ';
    if (section.kind === 'status') return MARITAL_STATE_OPTIONS.find((o) => o.value === detail.maritalState)?.label ?? '-';
    if (section.kind === 'retired') return 'ไม่ต้องกรอก';
    if (section.kind === 'derived') return 'อัตโนมัติ';
    const total = sectionDeclaredTotal(section, values);
    if (total > 0) return formatMoney(total);
    return sectionHasValue(section, values) ? 'กรอกแล้ว' : '-';
  };
  const navLabel = (section) => (section.no ? `ข้อ ${section.no} · ${SHORT_TITLES[section.key]}` : SHORT_TITLES[section.key]);
  const fileCount = evidence.files.length + evidence.signed.length;
  const navItems = [
    ...LOR_YOR_01_SECTIONS.map((section) => ({ key: section.key, label: navLabel(section), value: navValue(section) })),
    { key: 'sign', label: readOnly ? 'หลักฐาน' : 'หลักฐานและลงนาม', value: `${fileCount} ไฟล์` },
  ];
  const jumpTo = (key) => {
    setActiveSection(key);
    if (TABLE_SECTIONS.some((section) => section.key === key)) setRevealed((prev) => ({ ...prev, [key]: true }));
    setJump({ key });
  };

  // ---- right column ---------------------------------------------------------------------------------------
  const totalRows = LOR_YOR_01_SECTIONS
    .map((section) => ({ section, total: sectionDeclaredTotal(section, values) }))
    .filter((row) => row.total > 0);
  const hasOffForm = OFF_FORM_MONEY_KEYS.some((key) => Number(values[key] || 0) > 0);
  const steps = [
    { title: 'สร้างไฟล์ PDF แบบ ล.ย.01', note: 'จากข้อมูลที่กรอกไว้' },
    { title: 'พิมพ์และลงลายมือชื่อ', note: 'ในช่อง “ลงชื่อ...ผู้มีเงินได้”' },
    {
      title: 'แนบแบบที่ลงนามแล้ว',
      note: (
        <>
          {evidence.signed.map((file) => (
            <span key={file.id} className="block [overflow-wrap:anywhere]">
              {[file.name, bytesToLabel(file.size), file.pending ? 'รอส่ง' : ''].filter(Boolean).join(' · ')}{' '}
              {file.onRemove ? (
                <button type="button" className={cn(LINK, 'text-danger')} aria-label={`ลบไฟล์ ${file.name}`} onClick={file.onRemove}>ลบ</button>
              ) : null}
            </span>
          ))}
          {/* Only a STAGED file counts as signed for this filing: a revision's stored copy is the previous one. */}
          {!evidence.signed.some((file) => file.pending) && evidence.canAttach ? (
            <label className="m-0 block cursor-pointer text-xs font-bold text-link focus-within:underline">
              เลือกไฟล์ (PDF, JPG หรือ PNG)
              <input type="file" accept={ACCEPT} className="sr-only" aria-label="แนบแบบ ล.ย.01 ที่ลงนามแล้ว"
                onChange={(event) => { evidence.attach(SIGNED_FORM_EVIDENCE_KEY, event.target.files?.[0]); event.target.value = ''; }} />
            </label>
          ) : null}
        </>
      ),
    },
    { title: 'ยื่นให้ฝ่ายบุคคลตรวจสอบ' },
  ];
  const stepState = (index) => {
    if (signedFormAttached) return index < 3 ? 'done' : 'now';
    return index === 0 ? 'now' : 'todo';
  };

  return (
    <div data-ta-desk className={cn(deskCols, '[&_.text-sm]:leading-[1.45] [&_.text-xs]:leading-[1.45] grid-cols-[220px_minmax(0,1fr)_280px] desktop-wide:grid-cols-[270px_minmax(0,1fr)_320px]')}>
      <nav aria-label="หัวข้อในแบบ" className={cn(NAV_RAIL, 'grid gap-0.5 rounded-md border border-solid border-border bg-surface p-2')}>
        {navItems.map((item) => {
          const active = activeSection === item.key;
          return (
            <button key={item.key} type="button" aria-current={active ? 'true' : undefined} onClick={() => jumpTo(item.key)}
              className={cn('flex w-full cursor-pointer items-baseline justify-between gap-3 rounded-md border-0 px-3 py-[9px] text-left text-sm font-bold leading-[1.45]',
                active ? 'bg-primary-bg text-primary' : 'bg-transparent text-text-secondary hover:bg-surface-hover')}>
              <span className="min-w-0">{item.label}</span>
              <span className="shrink-0 font-normal tabular-nums text-text-muted">{item.value}</span>
            </button>
          );
        })}
      </nav>

      <div className={deskStack}>
        {identityPanel}
        {statusPanel}
        {childrenPanel}
        {itemsPanel}
        {lawReferences}
      </div>

      <aside aria-label="สรุปและยื่น" className={deskStack}>
        <DeskPanel title="รวมค่าลดหย่อนที่ประกาศ">
          <div className={deskBody}>
            {totalRows.length ? (
              <div>
                {totalRows.map(({ section, total }) => (
                  <div key={section.key} className="flex items-baseline justify-between gap-3 border-0 border-t border-solid border-border-subtle py-[9px] text-sm first:border-t-0 first:pt-0 last:pb-0">
                    <span className="text-text-muted">{navLabel(section)}</span>
                    <b className="whitespace-nowrap text-md tabular-nums">{formatMoney(total)}</b>
                  </div>
                ))}
              </div>
            ) : <p className={HINT}>ยังไม่ได้ประกาศรายการ</p>}
            {hasOffForm ? <p className={HINT}>ยอดรวมมีรายการที่ไม่มีช่องในแบบ ล.ย.01 ด้วย</p> : null}
          </div>
          <div className="flex items-baseline justify-between gap-3 border-0 border-t border-solid border-border-strong px-5 py-3.5 font-bold">
            <span>รวม</span>
            <b className="text-xl tabular-nums">{formatMoney(declaredAllowanceTotalFromValues(values))}</b>
          </div>
        </DeskPanel>

        <div id="ta-jump-sign" tabIndex={-1} className={deskStack}>
          {evidenceMode ? <TaxAllowanceEvidenceSummary evidence={evidence} activeSectionKey={activeSection} /> : null}
          {readOnly ? filedFormBlock : (
            <DeskPanel title="ตรวจทาน ลงนาม และยื่น">
              <div className={deskBody}>
                <ol className="m-0 grid list-none p-0">
                  {steps.map((step, index) => {
                    const state = stepState(index);
                    return (
                      <li key={step.title} aria-current={state === 'now' ? 'step' : undefined} className="grid grid-cols-[24px_minmax(0,1fr)] gap-2.5 py-2">
                        <span className={cn('grid size-6 place-items-center rounded-full border-[1.5px] border-solid text-xs font-bold',
                          state === 'done' && 'border-transparent bg-success-bg text-success-dark',
                          state === 'now' && 'border-primary bg-primary text-surface',
                          state === 'todo' && 'border-border-input text-text-muted')}>{index + 1}</span>
                        <span>
                          <b className="block text-sm">{step.title}</b>
                          {step.note ? <span className="block text-xs text-text-muted">{step.note}</span> : null}
                        </span>
                      </li>
                    );
                  })}
                </ol>
                {signedFormAttached ? null : <p className={HINT}>ยังยื่นไม่ได้ — แนบแบบ ล.ย.01 ที่ลงนามแล้วในขั้นที่ 3</p>}
              </div>
              <div className={deskFoot}>
                <button type="button" className={BTN_SEC} disabled={generatingPdf} aria-busy={generatingPdf} onClick={onGeneratePdf}>
                  สร้างไฟล์ PDF
                </button>
                <button type="submit" className={BTN_PRI} disabled={submitting || !canSubmit} aria-busy={submitting}>
                  {submitLabel}
                </button>
              </div>
            </DeskPanel>
          )}
        </div>
      </aside>
    </div>
  );
}
