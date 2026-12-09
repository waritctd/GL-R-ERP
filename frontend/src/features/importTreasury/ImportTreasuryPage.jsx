import { useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { hasPermission } from '../../app/permissions.js';
import { Button } from '../../components/common/Button.jsx';
import { ConfirmDialog } from '../../components/common/ConfirmDialog.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { StatePanel } from '../../components/common/StatePanel.jsx';
import { Tabs } from '../../components/common/Tabs.jsx';
import { ThaiDateInput } from '../../components/common/ThaiDateInput.jsx';
import { PageStack, Panel } from '../../components/common/Layout.jsx';
import { PhoneHeader } from '../../components/layout/PhoneShell.jsx';
import { PaymentsTab } from './PaymentsTab.jsx';
import { RatesTab } from './RatesTab.jsx';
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

function FileLine({ file }) {
  if (!file) return <span className="text-sm text-text-muted">ยังไม่มีไฟล์</span>;
  return (
    <span className="flex min-w-0 flex-col">
      <b className="text-sm [overflow-wrap:anywhere]">{file.fileName}</b>
      <small className="text-text-muted">{formatThaiDate(file.uploadedAt)}{file.uploadedByName ? ` · ${file.uploadedByName}` : ''}</small>
    </span>
  );
}

/** One factory: every file newest first, each downloadable; import adds and removes. */
function FactoryFilesModal({ factory, canWrite, onClose, showToast }) { // factory: { id, name }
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
  if (!canWrite) return <span className="text-sm">{factory.creditDays == null ? 'ไม่มีเครดิต' : `เครดิต ${factory.creditDays} วัน`}</span>;
  const commit = () => {
    const days = value === '' ? null : Number(value);
    if (days === (factory.creditDays ?? null)) return;
    if (days !== null && (!Number.isInteger(days) || days < 0 || days > 365)) { setValue(factory.creditDays ?? ''); showToast?.('error', 'วันเครดิตต้องเป็นเลข 0 ถึง 365'); return; }
    save.mutate(days);
  };
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="text-text-secondary">เครดิต</span>
      <input type="number" min="0" max="365" step="1" inputMode="numeric" className="min-h-11 w-20 text-base" placeholder="ไม่มี" aria-label={`วันเครดิต ${factory.name}`}
        data-testid={`credit-days-${factory.id}`} value={value} onChange={(e) => setValue(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }} />
      <span className="text-text-secondary">วัน</span>
    </label>
  );
}

function FactoryFilesTab({ canWrite, showToast }) {
  const [openId, setOpenId] = useState(null);
  const factories = useQuery({ queryKey: queryKeys.importTreasuryFactories(), queryFn: () => api.importTreasury.factories() });
  if (factories.isLoading) return <p className="m-0 text-sm text-text-muted">กำลังโหลด…</p>;
  if (factories.isError) return <StatePanel state="error" title="โหลดรายชื่อโรงงานไม่สำเร็จ" />;
  const items = factories.data?.items ?? [];
  const open = items.find((f) => f.id === openId);
  if (items.length === 0) return <StatePanel state="empty" title="ยังไม่มีโรงงานในระบบ" />;
  return (
    <Panel flush>
      <div className="flex flex-col" data-testid="factory-files-list">
        {items.map((f) => (
          <div key={f.id} className="grid gap-2 border-t border-border-subtle px-4 py-3 first:border-t-0 tablet:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1.4fr)_auto] tablet:items-center" data-testid={`factory-row-${f.id}`}>
            <span className="flex min-w-0 flex-col gap-1"><b>{f.name}</b><CreditDays factory={f} canWrite={canWrite} showToast={showToast} /></span>
            <span className="flex flex-col"><small className="font-bold text-text-secondary">{kindLabel('PRICE_LIST')}</small><FileLine file={f.priceList} /></span>
            <span className="flex flex-col"><small className="font-bold text-text-secondary">{kindLabel('CONDITIONS')}</small><FileLine file={f.conditions} /></span>
            <Button type="button" size="sm" variant="secondary" className="mobile:min-h-11" onClick={() => setOpenId(f.id)} data-testid={`factory-open-${f.id}`}>
              {canWrite ? 'เปิด / อัปโหลด' : 'เปิด'}
            </Button>
          </div>
        ))}
      </div>
      {open ? <FactoryFilesModal factory={open} canWrite={canWrite} showToast={showToast} onClose={() => setOpenId(null)} /> : null}
    </Panel>
  );
}

/** การเงินนำเข้า (spec 0016). Slice T1: the factory file box. The other tabs join as their slices ship. */
export function ImportTreasuryPage({ user, showToast }) {
  const canWrite = hasPermission(user.role, 'canManageImportTreasury');
  const [params, setParams] = useSearchParams();
  const tab = ['payments', 'rates'].includes(params.get('tab')) ? params.get('tab') : 'files';
  const setTab = (id) => setParams(id === 'files' ? {} : { tab: id }, { replace: true });
  return (
    <PageStack>
      <PhoneHeader title="การเงินนำเข้า" />
      <PageHeader title="การเงินนำเข้า" subtitle={canWrite ? 'ใบแจ้งหนี้โรงงาน ไฟล์ราคาและเงื่อนไขการขาย' : 'ดูอย่างเดียว · ฝ่ายนำเข้าเป็นผู้อัปโหลด'} />
      <Tabs idPrefix="import-treasury" ariaLabel="หมวดการเงินนำเข้า" value={tab} onChange={setTab} items={[{ id: 'payments', label: 'จ่ายโรงงาน' }, { id: 'rates', label: 'อัตราแลกเปลี่ยน' }, { id: 'files', label: 'ไฟล์ราคาโรงงาน' }]} />
      {tab === 'payments' ? <PaymentsTab canWrite={canWrite} showToast={showToast} /> : null}
      {tab === 'rates' ? <RatesTab canWrite={canWrite} showToast={showToast} /> : null}
      {tab === 'files' ? <FactoryFilesTab canWrite={canWrite} showToast={showToast} /> : null}
    </PageStack>
  );
}
