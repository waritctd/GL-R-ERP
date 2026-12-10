import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { DeskPanel } from '../../components/common/desk.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { Panel } from '../../components/common/Layout.jsx';
import { PHONE_BTN, PhoneCard, PhoneOption, PhoneSection } from '../../components/common/phone.jsx';
import { useIsDesktop, useIsMobile } from '../../hooks/useIsMobile.js';
import { cn } from '../../utils/cn.js';
import { downloadBlob } from '../../utils/download.js';
import { formatThaiMonthYearFromMonthInputValue, formatThaiMonthYearLongFromMonthInputValue, thaiMonths } from '../../utils/format.js';

const TITLE = 'เอกสารเงินเดือน';
const DOCUMENTS = [
  { id: 'slip', title: 'สลิปเงินเดือน', hint: 'รายได้ รายการหัก และเงินรับสุทธิ' },
  { id: 'certificate', title: 'หนังสือรับรองเงินเดือน', hint: 'ยื่นธนาคาร หรือขอวีซ่า' },
];
const LANGUAGES = [{ id: 'th', label: 'ภาษาไทย' }, { id: 'en', label: 'English' }];

const choiceClass = (selected) => cn(
  'flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md border-[1.5px] border-solid px-3.5 py-2.5 text-left font-[inherit] text-text',
  selected ? 'border-primary bg-primary-bg' : 'border-border-input bg-surface',
);

function Radio({ selected, onSelect, className, children }) {
  return (
    <button type="button" role="radio" aria-checked={selected} onClick={onSelect} className={cn(choiceClass(selected), className)}>
      {children}
    </button>
  );
}

/** A year at a time; only months whose payroll has been paid can be picked. */
function MonthPicker({ months, value, onPick }) {
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(null);
  const paid = new Map(months.map((item) => [item.month, item]));
  const years = months.map((item) => Number(item.month.slice(0, 4)));
  const shownYear = year ?? Number(value.month.slice(0, 4));

  useEffect(() => {
    if (!open) return undefined;
    const closeOnEscape = (event) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [open]);

  return (
    <div className="grid gap-2">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => { setYear(null); setOpen(!open); }}
        className={cn(choiceClass(false), 'w-full justify-between mobile:min-h-12')}
      >
        <span className="font-bold">{formatThaiMonthYearLongFromMonthInputValue(value.month)}</span>
        <Icon name="calendar" size={18} />
      </button>
      {open ? (
        <div role="dialog" aria-label="เลือกเดือน" className="grid gap-2.5 rounded-md border border-solid border-border bg-surface p-3">
          <div className="flex items-center justify-between gap-2">
            <Button variant="icon" aria-label="ปีก่อนหน้า" disabled={shownYear <= Math.min(...years)} onClick={() => setYear(shownYear - 1)}>
              <Icon name="chevronLeft" size={18} />
            </Button>
            <b className="tabular-nums">พ.ศ. {shownYear + 543}</b>
            <Button variant="icon" aria-label="ปีถัดไป" disabled={shownYear >= Math.max(...years)} onClick={() => setYear(shownYear + 1)}>
              <Icon name="chevronRight" size={18} />
            </Button>
          </div>
          <div className="grid grid-cols-6 gap-1.5 mobile:grid-cols-4">
            {thaiMonths.map((label, index) => {
              const month = `${shownYear}-${String(index + 1).padStart(2, '0')}`;
              const item = paid.get(month);
              const selected = month === value.month;
              return (
                <button
                  key={month}
                  type="button"
                  aria-pressed={selected}
                  disabled={!item}
                  title={item ? undefined : 'ยังไม่จ่ายเงินเดือน'}
                  onClick={() => { onPick(item); setOpen(false); }}
                  className={cn(
                    'min-h-11 cursor-pointer rounded-md border border-solid font-[inherit] text-md font-semibold disabled:cursor-not-allowed disabled:opacity-40',
                    selected ? 'border-primary bg-primary text-surface' : 'border-border-input bg-surface text-text',
                  )}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <p className="m-0 text-xs text-text-muted">เดือนที่กดไม่ได้คือยังไม่จ่ายเงินเดือน เลือกย้อนหลังได้ถึงเดือนที่เริ่มงาน</p>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Payslip or salary certificate for one paid month, downloaded at once. Without {@code employeeId} it is the
 * signed-in employee's own; with it, HR or CEO issue in that employee's name (the server decides who may).
 */
export function SalaryDocumentPanel({ employeeId }) {
  const issuing = employeeId != null;
  const isDesktop = useIsDesktop();
  const isMobile = useIsMobile();
  const [doc, setDoc] = useState('slip');
  const [picked, setPicked] = useState(null);
  const [lang, setLang] = useState('th');

  const query = useQuery({
    queryKey: queryKeys.salaryDocumentMonths(issuing ? employeeId : 'me'),
    queryFn: () => (issuing ? api.salaryDocuments.employeeMonths(employeeId) : api.salaryDocuments.myMonths()),
  });
  const months = query.data?.months ?? [];
  const month = picked ?? months[0];
  const signer = query.data?.signer;
  const certificate = doc === 'certificate';
  const label = DOCUMENTS.find((item) => item.id === doc).title;

  const download = useMutation({
    mutationFn: async () => {
      const { periodId } = month;
      let blob;
      if (certificate) {
        blob = await (issuing
          ? api.salaryDocuments.downloadEmployeeCertificate(employeeId, periodId, lang)
          : api.salaryDocuments.downloadMyCertificate(periodId, lang));
      } else {
        blob = await (issuing
          ? api.salaryDocuments.downloadEmployeePayslip(employeeId, periodId)
          : api.payroll.downloadOwnPayslip(periodId));
      }
      downloadBlob(blob, `${certificate ? 'salary-certificate' : 'payslip'}-${month.month}`, 'pdf');
    },
  });
  // A refusal belongs to the choice that caused it.
  const choose = (set) => (value) => { download.reset(); set(value); };

  let body;
  if (query.isPending) {
    body = <p className="m-0 text-sm text-text-muted">กำลังโหลด…</p>;
  } else if (query.isError) {
    body = (
      <p role="alert" className="m-0 text-sm text-danger">
        โหลดข้อมูลเอกสารเงินเดือนไม่สำเร็จ <Button variant="text" onClick={() => query.refetch()}>ลองอีกครั้ง</Button>
      </p>
    );
  } else if (!month) {
    body = <p className="m-0 text-sm text-text-muted">ยังไม่มีเดือนที่จ่ายเงินเดือน</p>;
  } else {
    body = (
      <>
        {issuing ? <p className="m-0 text-sm text-text-muted">ออกในนามพนักงานคนนี้ เห็นได้เฉพาะ HR และ CEO</p> : null}
        <div role="radiogroup" aria-label="เอกสาร" className="grid grid-cols-2 gap-2.5 mobile:grid-cols-1">
          {DOCUMENTS.map((item) => (isMobile ? (
            <PhoneOption key={item.id} selected={doc === item.id} onSelect={() => choose(setDoc)(item.id)} title={item.title} hint={item.hint} />
          ) : (
            <Radio key={item.id} selected={doc === item.id} onSelect={() => choose(setDoc)(item.id)}>
              <span className="grid min-w-0">
                <b>{item.title}</b>
                <small className="text-xs text-text-muted">{item.hint}</small>
              </span>
            </Radio>
          )))}
        </div>
        <div className={cn('grid gap-2.5', certificate && 'grid-cols-[minmax(0,1fr)_auto] mobile:grid-cols-1')}>
          <div className="grid content-start gap-1.5">
            <span className="text-xs font-bold text-text-muted">เดือน</span>
            <MonthPicker months={months} value={month} onPick={choose(setPicked)} />
          </div>
          {certificate ? (
            <div className="grid content-start gap-1.5">
              <span className="text-xs font-bold text-text-muted">ภาษา</span>
              <div role="radiogroup" aria-label="ภาษา" className="flex gap-2">
                {LANGUAGES.map((item) => (
                  <Radio key={item.id} selected={lang === item.id} onSelect={() => choose(setLang)(item.id)} className="justify-center font-bold mobile:min-h-12 mobile:flex-1">
                    {item.label}
                  </Radio>
                ))}
              </div>
            </div>
          ) : null}
        </div>
        {issuing && signer ? (
          <div className="flex flex-wrap items-center gap-3 rounded-md border border-dashed border-border-input px-3.5 py-2.5">
            {signer.signatureDataUrl ? <img src={signer.signatureDataUrl} alt="ลายมือชื่อผู้ลงนาม" className="h-10 w-28 object-contain" /> : null}
            <span className="grid">
              <b>{signer.nameTh ? `ลงนามโดย ${signer.nameTh}` : 'ยังไม่ได้ตั้งค่าผู้ลงนาม'}</b>
              {signer.signatureDataUrl ? <small className="text-xs text-text-muted">ใส่ลายมือชื่อให้อัตโนมัติ</small> : null}
            </span>
          </div>
        ) : null}
        {download.isError ? <p role="alert" className="m-0 text-sm text-danger">{download.error.message}</p> : null}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {isMobile ? null : (
            <span className="text-xs text-text-muted">
              {label} · {formatThaiMonthYearLongFromMonthInputValue(month.month)}
              {certificate ? ` · ${LANGUAGES.find((item) => item.id === lang).label}` : ''}
            </span>
          )}
          <Button className={cn(isMobile && PHONE_BTN)} loading={download.isPending} onClick={() => download.mutate()}>
            <Icon name="download" size={18} />
            {isMobile
              ? `ดาวน์โหลด${certificate ? 'หนังสือรับรอง' : 'สลิป'} ${formatThaiMonthYearFromMonthInputValue(month.month)}`
              : 'ดาวน์โหลด PDF'}
          </Button>
        </div>
      </>
    );
  }

  if (isDesktop) {
    return <DeskPanel title={TITLE} aria-label={TITLE}><div className="grid gap-3.5 px-5 pb-[18px]">{body}</div></DeskPanel>;
  }
  if (isMobile) {
    return <PhoneSection title={TITLE}><PhoneCard className="grid gap-3 px-4 py-3.5">{body}</PhoneCard></PhoneSection>;
  }
  return <Panel title={TITLE}><div className="grid gap-3.5">{body}</div></Panel>;
}
