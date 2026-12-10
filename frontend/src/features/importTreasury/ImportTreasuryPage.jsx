import { useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { hasPermission } from '../../app/permissions.js';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { ConfirmDialog } from '../../components/common/ConfirmDialog.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { StatePanel } from '../../components/common/StatePanel.jsx';
import { Tabs } from '../../components/common/Tabs.jsx';
import { ThaiDateInput } from '../../components/common/ThaiDateInput.jsx';
import { PageStack } from '../../components/common/Layout.jsx';
import { PhoneHeader } from '../../components/layout/PhoneShell.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { cn } from '../../utils/cn.js';
import { PaymentsTab } from './PaymentsTab.jsx';
import { RatesTab } from './RatesTab.jsx';
import { Segmented } from './Segmented.jsx';
import { formatFileSize, formatThaiDate } from '../../utils/format.js';

const KINDS = [
  { code: 'PRICE_LIST', label: 'ไฟล์ราคา' },
  { code: 'CONDITIONS', label: 'เงื่อนไขการขาย' },
];
const kindLabel = (code) => KINDS.find((k) => k.code === code)?.label ?? code;
const ACCEPT = '.pdf,.xlsx,.xls,.docx,.jpg,.jpeg,.png,.gif,.webp';

async function saveBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = fileName; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
}

/** One factory: every file newest first, each downloadable; import adds and removes. */
function FactoryFilesModal({ factory, canWrite, onClose, showToast, children }) { // factory: { id, name }
  const queryClient = useQueryClient();
  const input = useRef(null);
  const [kind, setKind] = useState('PRICE_LIST');
  const [file, setFile] = useState(null);
  const [note, setNote] = useState('');
  const [validFrom, setValidFrom] = useState('');
  const [removing, setRemoving] = useState(null);
  const key = queryKeys.importTreasuryFactoryFiles(factory.id);
  const files = useQuery({ queryKey: key, queryFn: () => api.importTreasury.factoryFiles(factory.id) });
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: key });
    queryClient.invalidateQueries({ queryKey: queryKeys.importTreasuryFactories() });
  };
  const upload = useMutation({
    mutationFn: () => api.importTreasury.uploadFactoryFile(factory.id, { kind, file, note: note.trim(), validFrom }),
    onSuccess: () => {
      setFile(null); setNote(''); setValidFrom('');
      refresh();
      showToast?.('success', 'อัปโหลดไฟล์แล้ว');
    },
    onError: (e) => showToast?.('error', e?.message ?? 'อัปโหลดไฟล์ไม่สำเร็จ'),
  });
  const remove = useMutation({
    mutationFn: (id) => api.importTreasury.removeFactoryFile(id),
    onSuccess: () => { setRemoving(null); refresh(); showToast?.('success', 'ลบไฟล์แล้ว'); },
    onError: (e) => { setRemoving(null); showToast?.('error', e?.message ?? 'ลบไฟล์ไม่สำเร็จ'); },
  });
  async function download(f) {
    try { saveBlob(await api.importTreasury.downloadFactoryFile(f.id), f.fileName); }
    catch (e) { showToast?.('error', e?.message ?? 'ดาวน์โหลดไม่สำเร็จ'); }
  }
  const items = files.data?.items ?? [];
  return (
    <Modal title={`${factory.name} · ไฟล์ราคาและเงื่อนไข`} onClose={onClose} testId="factory-files-modal" size="md">
      <div className="flex flex-col gap-4">
        {children}
        {canWrite ? (
          <div className="flex flex-col gap-3 rounded-md border border-border-subtle p-3" data-testid="factory-file-upload">
            <div className="flex flex-col gap-1">
              <label htmlFor="ff-kind" className="text-xs font-bold text-text-secondary">ประเภท</label>
              <select id="ff-kind" className="min-h-11 w-full text-base" value={kind} onChange={(e) => setKind(e.target.value)}>
                {KINDS.map((k) => <option key={k.code} value={k.code}>{k.label}</option>)}
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input ref={input} type="file" accept={ACCEPT} className="sr-only" tabIndex={-1} aria-label="เลือกไฟล์"
                data-testid="factory-file-input" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              <Button type="button" variant="secondary" onClick={() => input.current?.click()}>{file ? 'เปลี่ยนไฟล์' : 'เลือกไฟล์'}</Button>
              <span className="min-w-0 text-xs text-text-muted [overflow-wrap:anywhere]">{file?.name ?? 'PDF, Excel, Word หรือรูปภาพ ไม่เกิน 10 MB'}</span>
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="ff-note" className="text-xs font-bold text-text-secondary">หมายเหตุ (ไม่บังคับ)</label>
              <input id="ff-note" type="text" maxLength={255} className="min-h-11 w-full text-base" value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="ff-valid" className="text-xs font-bold text-text-secondary">ใช้ได้ตั้งแต่ (ไม่บังคับ)</label>
              <ThaiDateInput id="ff-valid" className="min-h-11 text-base" value={validFrom} onChange={(e) => setValidFrom(e.target.value)} />
            </div>
            <Button type="button" variant="primary" disabled={!file || upload.isPending} data-testid="factory-file-save" onClick={() => upload.mutate()}>
              อัปโหลด
            </Button>
          </div>
        ) : null}
        {files.isLoading ? <p className="m-0 text-sm text-text-muted">กำลังโหลด…</p> : null}
        {files.isError ? <StatePanel state="error" compact title="โหลดรายการไฟล์ไม่สำเร็จ" /> : null}
        {files.isSuccess && items.length === 0 ? <p className="m-0 text-sm text-text-muted">ยังไม่มีไฟล์ของโรงงานนี้</p> : null}
        <div className="flex flex-col" data-testid="factory-file-history">
          {items.map((f) => (
            <div key={f.id} className="flex min-h-11 flex-wrap items-center justify-between gap-2 border-t border-border-subtle py-2 first:border-t-0" data-testid={`factory-file-${f.id}`}>
              <span className="flex min-w-0 flex-col">
                <b className="text-sm [overflow-wrap:anywhere]">{kindLabel(f.kind)} · {f.fileName}</b>
                <small className="text-text-muted [overflow-wrap:anywhere]">
                  {[formatThaiDate(f.uploadedAt), f.uploadedByName, f.validFrom ? `ใช้ได้ตั้งแต่ ${formatThaiDate(f.validFrom)}` : null, f.note, formatFileSize(f.fileSize)].filter(Boolean).join(' · ')}
                </small>
              </span>
              <span className="flex items-center gap-2">
                <Button type="button" size="sm" variant="secondary" onClick={() => download(f)}>ดาวน์โหลด</Button>
                {canWrite ? <Button type="button" size="sm" variant="secondary" onClick={() => setRemoving(f)} data-testid={`factory-file-remove-${f.id}`}>ลบ</Button> : null}
              </span>
            </div>
          ))}
        </div>
      </div>
      <ConfirmDialog
        open={Boolean(removing)}
        title="ลบไฟล์นี้?"
        message={removing ? `${removing.fileName} จะถูกซ่อนจากรายการ (ระบบยังเก็บประวัติว่าใครลบเมื่อไร)` : ''}
        confirmLabel="ลบไฟล์"
        busy={remove.isPending}
        onConfirm={() => remove.mutate(removing.id)}
        onCancel={() => setRemoving(null)}
      />
    </Modal>
  );
}

/** Credit days of one factory: import types a number 0-365 (empty = no credit), saved on blur or Enter. */
function CreditDays({ factory, canWrite, showToast }) {
  const queryClient = useQueryClient();
  const [value, setValue] = useState(factory.creditDays ?? '');
  const save = useMutation({
    mutationFn: (days) => api.importTreasury.setCreditDays(factory.id, days),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.importTreasuryFactories() }),
    onError: (e) => { setValue(factory.creditDays ?? ''); showToast?.('error', e?.message ?? 'บันทึกวันเครดิตไม่สำเร็จ'); },
  });
  if (!canWrite) return <span>{factory.creditDays == null ? 'ไม่มีเครดิต' : `${factory.creditDays} วัน`}</span>;
  const commit = () => {
    const days = value === '' ? null : Number(value);
    if (days === (factory.creditDays ?? null)) return;
    if (days !== null && (!Number.isInteger(days) || days < 0 || days > 365)) { setValue(factory.creditDays ?? ''); showToast?.('error', 'วันเครดิตต้องเป็นเลข 0 ถึง 365'); return; }
    save.mutate(days);
  };
  return (
    <span className="inline-flex items-center gap-2">
      <input type="number" min="0" max="365" step="1" inputMode="numeric" className="min-h-9 w-16 px-2 text-right mobile:min-h-11" placeholder="—" aria-label={`เครดิต ${factory.name} (วัน)`}
        data-testid={`credit-days-${factory.id}`} value={value} onChange={(e) => setValue(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }} />
      วัน
    </span>
  );
}

/** A factory's newest file of one kind: the name downloads it. */
function FileCell({ file, onDownload, empty, phone }) {
  const icon = <Icon name="fileText" size={phone ? 14 : 16} className="shrink-0" />;
  if (!file) return <span className="flex items-center gap-1.5 text-text-muted">{phone ? icon : null}{empty}</span>;
  return (
    <span className="block min-w-0">
      <button type="button" onClick={() => onDownload(file)}
        className={cn('flex max-w-full cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-left font-[inherit] font-medium text-primary', phone && 'min-h-0')}>
        {icon}<span className={phone ? 'truncate' : '[overflow-wrap:anywhere]'}>{file.fileName}</span>
      </button>
      {/* AC-1 (spec 0016): the row says who uploaded the newest file. */}
      <span className="ml-[22px] block text-xs text-text-muted">{[phone ? null : formatThaiDate(file.uploadedAt), file.uploadedByName].filter(Boolean).join(' · ')}</span>
    </span>
  );
}

const TH = 'bg-surface-muted px-3 py-2.5 text-left text-xs font-semibold text-text-muted';
const CHIP = 'min-h-10 cursor-pointer rounded-pill border border-solid px-4 font-[inherit] text-sm font-semibold mobile:min-h-11';

function FactoryFilesTab({ canWrite, showToast }) {
  const phone = useIsMobile();
  const [openId, setOpenId] = useState(null);
  const [search, setSearch] = useState('');
  const [onlyEmpty, setOnlyEmpty] = useState(false);
  const factories = useQuery({ queryKey: queryKeys.importTreasuryFactories(), queryFn: () => api.importTreasury.factories() });
  if (factories.isLoading) return <p className="m-0 text-sm text-text-muted">กำลังโหลด…</p>;
  if (factories.isError) return <StatePanel state="error" title="โหลดรายชื่อโรงงานไม่สำเร็จ" />;
  const items = factories.data?.items ?? [];
  if (items.length === 0) return <StatePanel state="empty" title="ยังไม่มีโรงงานในระบบ" />;
  const open = items.find((f) => f.id === openId);
  const empty = items.filter((f) => !f.priceList && !f.conditions);
  const term = search.trim().toLowerCase();
  const shown = (onlyEmpty ? empty : items).filter((f) => f.name.toLowerCase().includes(term));
  async function download(file) {
    try { saveBlob(await api.importTreasury.downloadFactoryFile(file.id), file.fileName); }
    catch (e) { showToast?.('error', e?.message ?? 'ดาวน์โหลดไม่สำเร็จ'); }
  }
  const openButton = (f) => (
    <Button type="button" variant="secondary" className="min-h-10 shrink-0 mobile:min-h-11" onClick={() => setOpenId(f.id)} data-testid={`factory-open-${f.id}`}>
      {canWrite ? <><Icon name="upload" size={16} />อัปโหลด</> : 'เปิด'}
    </Button>
  );
  const chip = (on, label, value, testId) => (
    <button type="button" aria-pressed={on} onClick={() => setOnlyEmpty(value)} data-testid={testId}
      className={cn(CHIP, on ? 'border-primary bg-primary-bg text-primary' : 'border-border-strong bg-surface text-text-secondary')}>{label}</button>
  );
  return (
    <div className={cn('grid', phone ? 'gap-3' : 'gap-4')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="relative w-80 mobile:w-full">
          <Icon name="search" size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
          <input type="search" placeholder="ค้นหาโรงงาน" aria-label="ค้นหาโรงงาน" className="min-h-11 w-full pl-10" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
        <div className="flex gap-2">
          {chip(!onlyEmpty, `ทั้งหมด ${items.length}`, false, 'factory-chip-all')}
          {chip(onlyEmpty, `ยังไม่มีไฟล์ ${empty.length}`, true, 'factory-chip-empty')}
        </div>
      </div>
      {shown.length === 0 ? <StatePanel state="empty" title="ไม่พบโรงงาน" /> : phone ? (
        <ul className="m-0 grid list-none gap-3 p-0" data-testid="factory-files-list">
          {shown.map((f) => (
            <li key={f.id} className="flex items-center gap-2 rounded-xl border border-border bg-surface py-3 pl-4 pr-3 shadow-sm" data-testid={`factory-row-${f.id}`}>
              <span className="grid min-w-0 flex-1 gap-0.5 text-xs">
                <span className="flex flex-wrap items-baseline gap-2">
                  <b className="text-md">{f.name}</b>
                  <span className="text-text-muted">{f.creditDays == null ? 'ยังไม่ตั้งเครดิต' : `เครดิต ${f.creditDays} วัน`}</span>
                </span>
                <FileCell file={f.priceList} onDownload={download} empty="ยังไม่มีไฟล์ราคา" phone />
                <FileCell file={f.conditions} onDownload={download} empty="ยังไม่มีเงื่อนไข" phone />
              </span>
              {openButton(f)}
            </li>
          ))}
        </ul>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-surface shadow-sm">
          <table className="w-full table-fixed border-collapse" data-testid="factory-files-list">
            <thead>
              <tr>
                <th className={cn(TH, 'w-[16%] pl-5')}>โรงงาน</th>
                <th className={cn(TH, 'w-[16%]')}>เครดิต</th>
                <th className={cn(TH, 'w-[27%]')}>ไฟล์ราคา</th>
                <th className={cn(TH, 'w-[25%]')}>เงื่อนไขการขาย</th>
                <th className={cn(TH, 'w-[16%]')}><span className="sr-only">การดำเนินการ</span></th>
              </tr>
            </thead>
            <tbody>
              {shown.map((f) => (
                <tr key={f.id} className="h-14 border-t border-border" data-testid={`factory-row-${f.id}`}>
                  <th scope="row" className="px-5 text-left font-semibold [overflow-wrap:anywhere]">{f.name}</th>
                  <td className="px-3"><CreditDays factory={f} canWrite={canWrite} showToast={showToast} /></td>
                  <td className="px-3 py-1.5"><FileCell file={f.priceList} onDownload={download} empty="ยังไม่มี" /></td>
                  <td className="px-3 py-1.5"><FileCell file={f.conditions} onDownload={download} empty="ยังไม่มี" /></td>
                  <td className="px-5 text-right">{openButton(f)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open ? (
        <FactoryFilesModal factory={open} canWrite={canWrite} showToast={showToast} onClose={() => setOpenId(null)}>
          {phone && canWrite ? <div className="flex items-center gap-2">เครดิต <CreditDays factory={open} canWrite showToast={showToast} /></div> : null}
        </FactoryFilesModal>
      ) : null}
    </div>
  );
}

const TABS = [
  { id: 'payments', label: 'จ่ายโรงงาน', short: 'จ่ายโรงงาน' },
  { id: 'rates', label: 'อัตราแลกเปลี่ยน', short: 'อัตรา' },
  { id: 'files', label: 'ไฟล์ราคาโรงงาน', short: 'ไฟล์ราคา' },
];

/** การเงินนำเข้า (spec 0016): factory payments, exchange rates and the factory file box. */
export function ImportTreasuryPage({ user, showToast }) {
  const canWrite = hasPermission(user.role, 'canManageImportTreasury');
  const phone = useIsMobile();
  const [params, setParams] = useSearchParams();
  const tab = ['rates', 'files'].includes(params.get('tab')) ? params.get('tab') : 'payments';
  const setTab = (id) => setParams(id === 'payments' ? {} : { tab: id }, { replace: true });
  return (
    // The boards' column: 1120px, centred.
    <PageStack className="mx-auto max-w-[1120px]">
      <PhoneHeader title="การเงินนำเข้า" />
      {/* The boards draw no page title under the phone header; only a read-only user needs the line. */}
      {phone ? (canWrite ? null : <p className="m-0 text-md text-text-muted">ดูอย่างเดียว · ฝ่ายนำเข้าเป็นผู้อัปโหลด</p>)
        : <PageHeader title="การเงินนำเข้า" subtitle={canWrite ? 'ยอดค้างจ่ายโรงงาน อัตราแลกเปลี่ยน และไฟล์ราคาโรงงาน' : 'ดูอย่างเดียว · ฝ่ายนำเข้าเป็นผู้อัปโหลด'} />}
      {phone
        ? <Segmented idPrefix="import-treasury" label="หมวดการเงินนำเข้า" value={tab} onChange={setTab} items={TABS.map((t) => ({ id: t.id, label: t.short }))} />
        : <Tabs idPrefix="import-treasury" ariaLabel="หมวดการเงินนำเข้า" value={tab} onChange={setTab} items={TABS} tabClassName="text-md" />}
      {tab === 'payments' ? <PaymentsTab canWrite={canWrite} showToast={showToast} /> : null}
      {tab === 'rates' ? <RatesTab canWrite={canWrite} showToast={showToast} /> : null}
      {tab === 'files' ? <FactoryFilesTab canWrite={canWrite} showToast={showToast} /> : null}
    </PageStack>
  );
}
