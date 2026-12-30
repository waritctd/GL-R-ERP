import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { FileUploadField } from '../../components/common/FileUploadField.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { CustomerChooser } from '../deposits/AddresseePicker.jsx';
import { PICK_SOURCE_LABELS } from '../tickets/delivery/deliveryRound.js';
import { ADDRESS_MODES, BranchFields, HEAD_OFFICE, Segmented } from './Segmented.jsx';

// Spec 0038 (#167): what a slip's money is, and whose name and address the AI is issued in. The server checks it all.

export const KIND_OPTIONS = [['DEPOSIT', 'AI เงินมัดจำ'], ['BALANCE', 'IV ค่าสินค้า']];
const BADGE = 'self-start rounded-full bg-primary-bg px-2 py-0.5 text-2xs font-bold text-primary';
const ADDRESS_ACCEPT = 'image/jpeg,image/png,application/pdf';

export function SlipKindChip({ slip }) {
  const label = KIND_OPTIONS.find(([key]) => key === slip.moneyKind)?.[1];
  return <StatusBadge tone={label ? 'info' : 'neutral'}>{label ?? 'ไม่ระบุประเภท'}</StatusBadge>;
}

const branchFields = (branch) => (/^\d{5}$/.test(branch ?? '') ? { branchType: 'BRANCH', branchCode: branch } : { branchType: 'HEAD', branchCode: '' });
/** The branch a customer record prints: a company's (with a tax id), or a real branch code. Mirrors PaymentSlipService. */
const printedBranch = (c) => (c.branch && (c.taxId || c.branch !== HEAD_OFFICE) ? c.branch : null);
const EMPTY_ADDRESS = { addressMode: null, address: '', addressFile: null };

/**
 * The state behind {@link MoneyKindFields}. `forced`: a slip from a tax invoice is IV without being asked. `current`: the
 * slip being corrected; without it the dialog starts from the job's last sent-back slip, if any.
 */
export function useMoneyKind(ticketId, { forced = null, current = null } = {}) {
  const query = useQuery({
    enabled: !forced,
    queryKey: queryKeys.paymentSlipsAiCustomers(ticketId),
    queryFn: () => api.paymentSlips.aiCustomers(ticketId),
    retry: false,
  });
  const [value, setValue] = useState({ kind: null, pick: undefined, ...EMPTY_ADDRESS, branchType: null, branchCode: '' });
  const [error, setError] = useState('');
  const start = current ? { moneyKind: current.moneyKind, customerId: current.ai?.customerId, source: current.ai?.source } : query.data?.returned;
  const kind = forced ?? value.kind ?? start?.moneyKind ?? null;
  const choices = query.data?.choices ?? [];
  // the slip's own customer may not be among the job's names (picked from the list): then its copy stands in
  const starting = choices.find((c) => c.customerId === start?.customerId && c.source === start?.source)
    ?? (current?.ai ? { ...current.ai } : null);
  const chosen = value.pick !== undefined ? value.pick : starting;
  // a file already on the corrected slip still counts for the same customer
  const keptFile = chosen && chosen.customerId === current?.ai?.customerId ? current.ai.addressFileName : null;
  // while the record has no address both ways stay open, so a wrong file can be replaced
  const needsAddress = Boolean(chosen) && !chosen.address;
  const addressMode = value.addressMode ?? (keptFile ? 'FILE' : 'TYPE');
  const branch = value.branchType ? value : branchFields(chosen?.branch);
  const set = (patch) => { setValue((v) => ({ ...v, ...patch })); setError(''); };

  /** The first thing still missing, as the words to show; '' when it can be sent. */
  const check = () => {
    let problem = '';
    if (!kind) problem = 'เลือกประเภทการรับเงินก่อน';
    else if (kind === 'DEPOSIT') {
      if (!chosen) problem = 'เลือกลูกค้าที่จะออก AI';
      else if (needsAddress && addressMode === 'TYPE' && !value.address.trim()) problem = keptFile ? '' : 'พิมพ์ที่อยู่สำหรับออก AI';
      else if (needsAddress && addressMode === 'TYPE' && branch.branchType === 'BRANCH' && !/^\d{5}$/.test(branch.branchCode)) problem = 'ใส่รหัสสาขา 5 หลัก';
      else if (needsAddress && addressMode === 'FILE' && !value.addressFile && !keptFile) problem = 'แนบไฟล์ที่อยู่สำหรับออก AI';
    }
    setError(problem);
    return problem;
  };

  const payload = () => {
    if (kind !== 'DEPOSIT') return { moneyKind: kind };
    const typed = needsAddress && addressMode === 'TYPE' && value.address.trim() !== '';
    return {
      moneyKind: kind,
      aiCustomerId: chosen?.customerId,
      aiCustomerSource: chosen?.source,
      aiAddress: typed ? value.address.trim() : undefined,
      aiBranch: typed ? (branch.branchType === 'BRANCH' ? branch.branchCode : HEAD_OFFICE) : undefined,
      addressFile: needsAddress && addressMode === 'FILE' ? value.addressFile : undefined,
    };
  };

  return { forced, query, value, set, error, kind, chosen, choices, branch, needsAddress, addressMode, keptFile, check, payload };
}

function AiCustomer({ idPrefix, state }) {
  const { query, value, set, chosen, choices, branch, needsAddress, addressMode, keptFile } = state;
  // a new chooser after every pick, so "เปลี่ยน" never reopens the new customer form that was just saved
  const [picks, setPicks] = useState(0);
  const pick = (customer, file) => { if (!customer) setPicks((n) => n + 1); set({
    pick: customer, ...EMPTY_ADDRESS, branchType: null, branchCode: '',
    ...(file ? { addressMode: 'FILE', addressFile: file } : {}),
  }); };
  const fromList = (c, file) => pick({ customerId: c.id, source: 'LIST', name: c.name, taxId: c.taxId, branch: c.branch, address: c.address }, file);
  return (
    <section aria-labelledby={`${idPrefix}-ai-title`} className="flex flex-col gap-2.5 rounded-md border border-border-subtle bg-surface-muted p-3">
      <h3 id={`${idPrefix}-ai-title`} className="m-0 text-sm font-bold text-text">ลูกค้าที่จะออก AI <span className="text-danger">*</span></h3>
      {chosen ? (
        <div className="flex flex-col gap-2.5 rounded-md border border-border bg-surface p-3" data-testid="ai-customer-card">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-1">
              <b className="break-words text-base">{chosen.name}</b>
              <span className={BADGE}>{PICK_SOURCE_LABELS[chosen.source]}</span>
            </div>
            <Button type="button" variant="secondary" className="min-h-11 shrink-0" onClick={() => pick(null)}>เปลี่ยน</Button>
          </div>
          <dl className="m-0 grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
            {[['เลขผู้เสียภาษี', chosen.taxId], ['สาขา', printedBranch(chosen)], ['ที่อยู่', chosen.address || keptFile]].map(([label, text]) => (
              <div key={label} className="contents">
                <dt className="text-text-muted">{label}</dt>
                <dd className="m-0 break-words">{text || '-'}</dd>
              </div>
            ))}
          </dl>
          {needsAddress ? (
            <>
              {keptFile ? null : <p className="m-0 rounded-md border border-warning-border bg-warning-bg-soft px-2.5 py-1.5 text-xs font-bold text-warning-dark">ลูกค้านี้ยังไม่มีที่อยู่ ใส่ที่อยู่ก่อนแนบสลิป</p>}
              <span className="text-sm font-bold text-text">ที่อยู่</span>
              <Segmented label="ที่อยู่" options={ADDRESS_MODES} value={addressMode} onChange={(mode) => set({ addressMode: mode })} />
              {addressMode === 'TYPE' ? (
                <>
                  <textarea id={`${idPrefix}-ai-address`} aria-label="ที่อยู่สำหรับออก AI" rows={3} className="min-h-20" maxLength={2000}
                    value={value.address} onChange={(e) => set({ address: e.target.value })}
                    placeholder="เลขที่ ถนน แขวง/ตำบล เขต/อำเภอ จังหวัด รหัสไปรษณีย์" />
                  <BranchFields idPrefix={`${idPrefix}-ai`} branchType={branch.branchType} branchCode={branch.branchCode} onChange={set} />
                </>
              ) : (
                <FileUploadField id={`${idPrefix}-ai-file`} aria-label="ไฟล์ที่อยู่" accept={ADDRESS_ACCEPT} buttonLabel="เลือกไฟล์"
                  emptyLabel={value.addressFile?.name ?? (keptFile ? `ไฟล์ปัจจุบัน: ${keptFile}` : undefined)} onChange={(e) => set({ addressFile: e.target.files?.[0] ?? null })} />
              )}
            </>
          ) : null}
        </div>
      ) : null}
      {/* hidden, not removed: a new customer half typed stays while the sender looks at IV or a choice */}
      <div hidden={Boolean(chosen)}>
        <div className="flex flex-col gap-2">
          {query.isLoading ? <p className="m-0 text-xs text-text-muted">กำลังโหลด…</p> : null}
          {query.error ? <p role="alert" className="m-0 text-xs font-bold text-danger">{query.error.message || 'โหลดรายชื่อลูกค้าไม่สำเร็จ'}</p> : null}
          {choices.length ? (
            <>
              <p className="m-0 text-xs text-text-secondary">เลือกจากชื่อที่อยู่ในงานนี้</p>
              <div className="grid grid-cols-2 gap-2 mobile:grid-cols-1">
                {choices.map((choice) => (
                  <button key={choice.customerId} type="button" onClick={() => pick(choice)}
                    className="flex min-h-16 cursor-pointer flex-col gap-1 rounded-md border border-solid border-border-input bg-surface px-3 py-2.5 text-left text-text hover:bg-surface-hover">
                    <span className="break-words text-sm font-semibold">{choice.name}</span>
                    <span className={BADGE}>{PICK_SOURCE_LABELS[choice.source]}</span>
                  </button>
                ))}
              </div>
            </>
          ) : null}
          {query.data?.canSearch ? (
            // the chooser's own box would sit inside this one
            <div className="[&>div]:p-0"><CustomerChooser key={picks} id={`${idPrefix}-ai-customer`} label="หรือค้นหาลูกค้าอื่น" focusSearch={false}
              placeholder="พิมพ์ชื่อหรือเลขผู้เสียภาษี" requireAddress onPick={fromList} /></div>
          ) : null}
          {query.data && !query.data.canSearch && !choices.length
            ? <p className="m-0 text-xs font-bold text-warning-dark">งานนี้ไม่มีชื่อลูกค้าในรายชื่อ ให้ฝ่ายขายแนบสลิปมัดจำ</p> : null}
        </div>
      </div>
    </section>
  );
}

/** ประเภทการรับเงิน, and under AI who it is issued to. */
export function MoneyKindFields({ idPrefix, state }) {
  const { forced, kind, set, error } = state;
  const [opened, setOpened] = useState(false);
  if (kind === 'DEPOSIT' && !opened) setOpened(true);
  return (
    <>
      <div className="grid gap-1.5">
        <span className="text-sm font-bold text-text">ประเภทการรับเงิน <span className="text-danger">*</span></span>
        <Segmented label="ประเภทการรับเงิน" options={KIND_OPTIONS} value={kind} invalid={Boolean(error) && !kind}
          disabledKey={forced ? 'DEPOSIT' : undefined} onChange={(next) => set({ kind: next })} />
        {error && !kind ? <p role="alert" className="m-0 text-sm font-bold text-danger">{error}</p> : null}
      </div>
      {opened ? <div hidden={kind !== 'DEPOSIT'}><AiCustomer idPrefix={idPrefix} state={state} /></div> : null}
    </>
  );
}

/** ออก AI ในนาม, with one tap to copy (AC-6). Renders nothing unless the slip is a deposit that names someone. */
export function SlipAiBlock({ slip }) {
  const [copied, setCopied] = useState('');
  const ai = slip?.moneyKind === 'DEPOSIT' ? slip.ai : null;
  if (!ai) return null;
  const lines = [ai.name, [ai.taxId ? `เลขผู้เสียภาษี ${ai.taxId}` : null, ai.branch].filter(Boolean).join(' · '), ai.address].filter(Boolean);
  const copy = () => Promise.resolve()
    .then(() => navigator.clipboard.writeText(lines.join('\n')))
    .then(() => setCopied('คัดลอกแล้ว'), () => setCopied('คัดลอกไม่สำเร็จ'));
  return (
    <div className="flex items-start justify-between gap-3 rounded-md border border-border-subtle bg-surface-muted p-3" data-testid="slip-ai">
      <div className="flex min-w-0 flex-col gap-0.5 text-sm [overflow-wrap:anywhere]">
        <span className="text-xs text-text-muted">ออก AI ในนาม</span>
        <b>{lines[0]}</b>
        {lines.slice(1).map((line) => <span key={line} className="whitespace-pre-line">{line}</span>)}
        {ai.addressAttachmentId != null ? (
          <a className="inline-flex min-h-11 items-center self-start font-bold text-link hover:underline"
            href={api.paymentSlips.addressFileUrl(slip.id, true)} target="_blank" rel="noreferrer">{`ไฟล์ที่อยู่: ${ai.addressFileName}`}</a>
        ) : null}
        <span role="status" className="text-xs text-success-dark">{copied}</span>
      </div>
      <Button type="button" variant="secondary" className="min-h-11 shrink-0" onClick={copy}>คัดลอก</Button>
    </div>
  );
}
