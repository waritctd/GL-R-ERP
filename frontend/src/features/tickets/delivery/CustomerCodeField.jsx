/* Tokens only. รหัสลูกค้า of one คำขอส่งของ (spec 0022): the accounting register's code, optional everywhere. The row shows it
 * (or a neutral ยังไม่ระบุ), and whoever the server lets edit (round.canEditCustomerCode) opens the picker: codes this customer
 * used before, then register codes with a similar name, and a create form when round.canCreateCustomerCode. */
import { useDeferredValue, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../../api/index.js';
import { queryKeys } from '../../../api/queryKeys.js';
import { Button } from '../../../components/common/Button.jsx';
import { FormField } from '../../../components/common/FormField.jsx';
import { Modal } from '../../../components/common/Modal.jsx';
import { SafeForm } from '../../../components/common/SafeForm.jsx';
import { bangkokTodayIso, formatThaiDate } from '../../../utils/format.js';
import { cn } from '../../../utils/cn.js';

const INPUT = 'w-full min-h-11 rounded-md border-[1.5px] border-border-input bg-surface px-3 text-base font-normal text-text';

// The day the code was set, on the Bangkok calendar, in Buddhist era years.
function setOnText(iso) {
  return iso ? formatThaiDate(`${bangkokTodayIso(new Date(iso))}T00:00:00`) : '';
}

function useRefreshRounds(ticketId) {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.deliveryRequests(ticketId) });
    queryClient.invalidateQueries({ queryKey: queryKeys.ticketDetail(ticketId) }); // the job's history
    queryClient.invalidateQueries({ queryKey: ['delivery-rounds'] }); // the round page, the report and the picker's lists
  };
}

/** One line on a round: the code and its register name, who set it and when, and the change button when allowed. */
export function CustomerCodeRow({ round, ticketId }) {
  const [open, setOpen] = useState(false);
  const code = round.customerCode ?? null;
  const by = round.customerCodeSetByName && round.customerCodeSetAt
    ? `${round.customerCodeSetByName} ระบุ ${setOnText(round.customerCodeSetAt)}` : null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-border bg-surface px-4 py-2 text-sm" data-testid="customer-code-row">
      <p className="m-0 min-w-0 flex-1 [overflow-wrap:anywhere]">
        <span className="text-text-secondary">รหัสลูกค้า </span>
        {code ? (
          <>
            <b className="font-mono" data-testid="customer-code-value">{code}</b>
            {round.customerCodeName ? <span> {round.customerCodeName}</span> : null}
            {by ? <span className="text-text-muted"> · {by}</span> : null}
          </>
        ) : (
          <><span>ยังไม่ระบุ</span> <span className="text-text-muted">ไม่บังคับ</span></>
        )}
      </p>
      {round.canEditCustomerCode ? (
        <Button type="button" variant="secondary" size="sm" className="min-h-11 md:min-h-8" data-testid="customer-code-edit" onClick={() => setOpen(true)}>
          {code ? 'เปลี่ยนรหัส' : 'เลือกรหัสลูกค้า'}
        </Button>
      ) : null}
      {open ? <CustomerCodePicker round={round} ticketId={ticketId} onClose={() => setOpen(false)} /> : null}
    </div>
  );
}

function CodeChoice({ item, selected, onPick, detail }) {
  return (
    <li>
      <button type="button" aria-pressed={selected} data-testid={`customer-code-choice-${item.code}`} onClick={() => onPick(item.code)}
        className={cn('flex min-h-12 w-full cursor-pointer flex-col items-start gap-0.5 rounded-md border-[1.5px] px-3 py-2 text-left font-[inherit]',
          selected ? 'border-primary bg-primary-bg' : 'border-border bg-surface')}>
        <span className="text-[0.9375rem]"><b className="font-mono">{item.code}</b> {item.name ?? ''}</span>
        {detail ? <small className="text-xs text-text-muted">{detail}</small> : null}
      </button>
    </li>
  );
}

export function CustomerCodePicker({ round, ticketId, onClose }) {
  const refresh = useRefreshRounds(ticketId);
  const queryClient = useQueryClient();
  const [q, setQ] = useState('');
  const query = useDeferredValue(q.trim());
  const [picked, setPicked] = useState(round.customerCode ?? null);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState({ code: '', name: '', taxId: '', branch: '' });
  const [error, setError] = useState(null);
  const options = useQuery({
    queryKey: queryKeys.customerCodeOptions(round.id, query),
    queryFn: () => api.deliveryRequests.customerCodeOptions(round.id, query),
  });
  const save = useMutation({
    mutationFn: (code) => api.deliveryRequests.setCustomerCode(round.id, code),
    onSuccess: () => { refresh(); onClose(); },
    onError: (e) => setError(e?.message || 'บันทึกไม่สำเร็จ'),
  });
  const create = useMutation({
    mutationFn: () => api.deliveryRequests.createCustomerCode(round.id, {
      code: draft.code.trim(), name: draft.name.trim(), taxId: draft.taxId.trim() || null, branch: draft.branch.trim() || null, apply: true,
    }),
    onSuccess: () => {
      refresh();
      queryClient.invalidateQueries({ queryKey: queryKeys.accountingCodes() }); // the customer form's code list
      onClose();
    },
    onError: (e) => setError(e?.message || 'สร้างรหัสไม่สำเร็จ'),
  });
  const busy = save.isPending || create.isPending;
  const used = options.data?.used ?? [];
  const matches = options.data?.matches ?? [];
  const canCreate = Boolean(options.data?.canCreate);
  const pick = (code) => { setError(null); setPicked(code); };
  const set = (key) => (e) => setDraft((d) => ({ ...d, [key]: e.target.value }));
  const footer = creating ? (
    <>
      <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>ยกเลิก</Button>
      <Button type="submit" form="customer-code-create" disabled={busy || !draft.code.trim() || !draft.name.trim()} data-testid="customer-code-create-submit">
        สร้างรหัสและใช้กับคำขอนี้
      </Button>
    </>
  ) : (
    <>
      <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>ยกเลิก</Button>
      {round.customerCode ? (
        <Button type="button" variant="text" className="min-h-11" disabled={busy} data-testid="customer-code-clear" onClick={() => save.mutate(null)}>ไม่ระบุรหัส</Button>
      ) : null}
      <Button type="button" disabled={busy || !picked || picked === round.customerCode} data-testid="customer-code-save" onClick={() => save.mutate(picked)}>
        บันทึกรหัสลูกค้า
      </Button>
    </>
  );
  return (
    <Modal title={creating ? 'สร้างรหัสลูกค้าใหม่' : 'เลือกรหัสลูกค้า'} subtitle={`คำขอส่งของ ครั้งที่ ${round.roundNo} · ไม่บังคับ`}
      onClose={busy ? undefined : onClose} footer={footer} size="sm" testId="customer-code-picker">
      {creating ? (
        <SafeForm id="customer-code-create" className="grid gap-3" onSubmit={() => { setError(null); create.mutate(); }}>
          <FormField label="รหัสลูกค้า" htmlFor="cc-code" required>
            <input id="cc-code" className={cn(INPUT, 'font-mono')} value={draft.code} maxLength={20} autoComplete="off" onChange={set('code')} />
          </FormField>
          <FormField label="ชื่อตามทะเบียนบัญชี" htmlFor="cc-name" required>
            <input id="cc-name" className={INPUT} value={draft.name} maxLength={200} autoComplete="off" onChange={set('name')} />
          </FormField>
          <FormField label="เลขผู้เสียภาษี" htmlFor="cc-tax" optional phoneMarks>
            <input id="cc-tax" className={INPUT} value={draft.taxId} maxLength={20} inputMode="numeric" autoComplete="off" onChange={set('taxId')} />
          </FormField>
          <FormField label="สาขา" htmlFor="cc-branch" optional phoneMarks>
            <input id="cc-branch" className={INPUT} value={draft.branch} maxLength={100} autoComplete="off" onChange={set('branch')} />
          </FormField>
          <Button type="button" variant="text" className="min-h-11 justify-self-start" onClick={() => { setError(null); setCreating(false); }}>กลับไปเลือกจากรายการ</Button>
        </SafeForm>
      ) : (
        <div className="grid gap-3">
          <input type="search" className={INPUT} value={q} placeholder="ค้นหาจากรหัส ชื่อ หรือเลขผู้เสียภาษี" aria-label="ค้นหารหัสลูกค้า"
            data-testid="customer-code-search" onChange={(e) => setQ(e.target.value)} />
          {options.isError ? <p role="alert" className="m-0 text-sm text-danger">{options.error?.message || 'โหลดรายการไม่สำเร็จ'}</p> : null}
          {used.length > 0 ? (
            <section className="grid gap-2">
              <h3 className="m-0 text-[0.8125rem] font-bold text-text-secondary">รหัสที่ลูกค้ารายนี้เคยใช้</h3>
              <ul className="m-0 grid list-none gap-2 p-0">
                {used.map((u) => (
                  <CodeChoice key={u.code} item={u} selected={picked === u.code} onPick={pick}
                    detail={[`ใช้ ${u.uses} ครั้ง`, u.lastUsedOn ? `ล่าสุด ${formatThaiDate(u.lastUsedOn)}` : null].filter(Boolean).join(' · ')} />
                ))}
              </ul>
            </section>
          ) : null}
          {matches.length > 0 ? (
            <section className="grid gap-2">
              <h3 className="m-0 text-[0.8125rem] font-bold text-text-secondary">รหัสอื่นในทะเบียนที่ชื่อใกล้เคียง</h3>
              <ul className="m-0 grid list-none gap-2 p-0">
                {matches.map((m) => (
                  <CodeChoice key={m.code} item={m} selected={picked === m.code} onPick={pick}
                    detail={[m.taxId ? `เลขผู้เสียภาษี ${m.taxId}` : null, m.branch].filter(Boolean).join(' · ')} />
                ))}
              </ul>
            </section>
          ) : null}
          {options.isPending ? <p role="status" className="m-0 text-sm text-text-muted">กำลังโหลดรายการรหัส…</p> : null}
          {options.isSuccess && used.length === 0 && matches.length === 0 ? (
            <p className="m-0 text-sm text-text-muted" data-testid="customer-code-none">
              {query ? 'ไม่พบรหัสที่ตรงกัน' : 'ยังไม่มีรหัสที่ลูกค้ารายนี้เคยใช้หรือชื่อใกล้เคียง ค้นหาจากรหัส ชื่อ หรือเลขผู้เสียภาษีได้'}
            </p>
          ) : null}
          {canCreate ? (
            <Button type="button" variant="text" className="min-h-11 justify-self-start" data-testid="customer-code-create"
              onClick={() => { setError(null); setDraft((d) => ({ ...d, code: d.code || q.trim() })); setCreating(true); }}>
              สร้างรหัสใหม่
            </Button>
          ) : null}
        </div>
      )}
      {error ? <p role="alert" className="m-0 mt-3 text-sm font-bold text-danger" data-testid="customer-code-error">{error}</p> : null}
    </Modal>
  );
}
