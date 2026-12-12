import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { cn } from '../../utils/cn.js';
import { DataTable } from '../../components/common/DataTable.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { Panel } from '../../components/common/Layout.jsx';
import { PHONE_PAD, PILL_TONE, PhoneCard, PhonePill } from '../../components/common/phone.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { formatThaiDate } from '../../utils/format.js';
import { IMPORT_STEPS, importStepIndex } from '../importProgress/importSteps.js';
import { formatQty, STEP_DATE_KEY, stepLabel, stepTone } from '../fulfilment/shipmentRounds.js';

// Whole literal, one track per column (6, ND3): product, lot, quantity, status, expected, the open button.
const INCOMING_GRID = 'grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,0.9fr)_minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,0.6fr)]';

const lotWhen = (lot) => (lot.step === 'RECEIVED'
  ? `ถึง ${formatThaiDate(lot.receivedOn ?? lot.arrivedOn)}`
  : lot.expectedOn ? `คาดว่าถึง ${formatThaiDate(lot.expectedOn)}` : 'ยังไม่มีกำหนด');
// 'ครบทั้งใบ' = one lot carries the whole IR, and it must not sit beside a shortage
const lotNote = (lot) => (lot.lotCount > 1 || (lot.receivedQty != null && Number(lot.receivedQty) < Number(lot.qty))
  ? `ล็อต ${lot.lotNo} จาก ${lot.lotCount}` : 'ครบทั้งใบ');
const lotQtyText = (lot) => (lot.receivedQty != null && Number(lot.receivedQty) !== Number(lot.qty)
  ? `${formatQty(lot.receivedQty)} จาก ${formatQty(lot.qty)} ${lot.unit ?? ''}`
  : `${formatQty(lot.qty)} ${lot.unit ?? ''}`).trim();

// Short arrival: what is missing of a received lot (null when it arrived in full or has not arrived).
const lotShortfall = (lot) => (lot.receivedQty != null && Number(lot.receivedQty) < Number(lot.qty)
  ? `ขาด ${formatQty(Number(lot.qty) - Number(lot.receivedQty))} ${lot.unit ?? ''}`.trim() : null);

/** N06: one lot, read-only: its steps with dates, the vessel, the customer's wanted date, and a message to import. */
export function LotSheet({ ticketId, ir, lot, wantedBy, canMessage, showToast, onClose }) {
  const [message, setMessage] = useState('');
  const [writing, setWriting] = useState(false);
  const send = useMutation({
    // The existing deal comment: import reads the deal's thread on its own deal page.
    mutationFn: () => api.tickets.comment(ticketId, { message: `ถึงฝ่ายนำเข้า · ${ir.docNumber} · ${lot.product} (${lotNote(lot)}): ${message.trim()}` }),
    onSuccess: () => { showToast?.('success', 'ส่งข้อความถึงฝ่ายนำเข้าแล้ว'); setWriting(false); setMessage(''); },
    onError: (e) => showToast?.('error', e?.message ?? 'ส่งข้อความไม่สำเร็จ'),
  });
  const current = importStepIndex(lot.step);
  const isDone = (i) => i < current || lot.step === 'RECEIVED';
  return (
    <Modal title={`ล็อต ${lot.lotNo} จาก ${lot.lotCount}`} closeLabel="ปิด" onClose={onClose} testId="incoming-lot-sheet">
      <div className="flex flex-col gap-4">
        <div>
          <p className="m-0 text-xl font-bold leading-[1.3]">{lot.product} · {lotQtyText(lot)}</p>
          <p className="m-0 mt-1 text-sm text-text-muted">{ir.factoryName} · {ir.docNumber}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <StatusBadge tone={stepTone(lot.step)}>{stepLabel(lot.step)}</StatusBadge>
          <span>{lotNote(lot)}</span>
          {lotShortfall(lot) ? <b className="text-danger-dark" data-testid="lot-shortfall">{lotShortfall(lot)}</b> : null}
        </div>
        <ol className="m-0 flex list-none flex-col p-0" aria-label="ขั้นตอนของล็อต">
          {IMPORT_STEPS.map((s, i) => (
            <li key={s.code} data-step={s.code} className="flex min-h-11 items-center justify-between gap-3 border-t border-border-subtle py-2 first:border-t-0">
              <span aria-hidden="true" className={cn('grid size-7 shrink-0 place-items-center rounded-full text-sm font-bold',
                isDone(i) ? 'bg-success text-surface' : i === current ? 'bg-primary text-surface' : 'bg-surface-subtle text-text-muted')}>
                {isDone(i) ? <Icon name="check" size={16} /> : i + 1}
              </span>
              <b className={cn('flex-1 text-sm', i > current && 'text-text-muted')}>{s.label}</b>
              <span className="text-xs text-text-muted">{lot[STEP_DATE_KEY[s.code]] ? formatThaiDate(lot[STEP_DATE_KEY[s.code]]) : i > current ? 'ยังไม่ถึง' : '-'}</span>
            </li>
          ))}
        </ol>
        <div className="flex flex-col text-sm">
          {[['ชื่อเรือ / เที่ยวบิน / รถ', lot.vessel], ['ท่าเรือ', lot.port], ['ออกจากต้นทาง', lot.etdActualOn && formatThaiDate(lot.etdActualOn)],
            ['คาดว่าถึงไทย', lot.etaOn && formatThaiDate(lot.etaOn)], ['ลูกค้าต้องการของ', wantedBy]].filter(([, v]) => v).map(([k, v]) => (
            <div key={k} className="flex justify-between gap-3 border-t border-border-subtle py-1.5 first:border-t-0"><span className="text-text-muted">{k}</span><b className="text-right">{v}</b></div>
          ))}
        </div>
        {canMessage ? (writing ? (
          <div className="flex flex-col gap-2">
            <label htmlFor="incoming-message" className="text-xs font-bold text-text-secondary">ข้อความถึงฝ่ายนำเข้า</label>
            <textarea id="incoming-message" className="min-h-24 w-full text-base" value={message} onChange={(e) => setMessage(e.target.value)} />
            <Button type="button" variant="primary" disabled={send.isPending || !message.trim()} onClick={() => send.mutate()} data-testid="incoming-message-send">ส่งข้อความ</Button>
          </div>
        ) : (
          <Button type="button" variant="secondary" onClick={() => setWriting(true)} data-testid="incoming-message-open">ส่งข้อความถึงฝ่ายนำเข้า</Button>
        )) : null}
      </div>
    </Modal>
  );
}

/**
 * N05 / ND3 ของกำลังมา — the deal's incoming goods on its ส่งของ tab: one block per IR with a received / ordered meter, one row
 * per lot (status and expected date: the round's ETA, else the IR's expected arrival) and a รอจัดรอบนำเข้า row for quantity on
 * no round. An IR on one whole round shows one row, ครบทั้งใบ. Read-only; no price, no factory document. Renders nothing
 * for a deal with no issued IR.
 */
/** `collapsed` (RV2): the whole tracker sits behind one closed row, "6 ขั้นตอน · ยังไม่เริ่ม". */
export function IncomingGoodsPanel({ ticketId, canMessage = false, showToast, collapsed = false }) {
  const [open, setOpen] = useState(null); // { ir, lot }
  const phone = useIsMobile();
  const query = useQuery({
    queryKey: queryKeys.ticketIncoming(ticketId),
    queryFn: () => api.tickets.incoming(ticketId),
    enabled: !!ticketId,
    retry: false,
  });
  const data = query.data;
  // a failed read must not look like a deal with no issued IR (a 403 is "not for you": nothing to show)
  if (query.isError && query.error?.status !== 403) {
    return (
      <Panel title="ของกำลังมา" data-testid="incoming-error">
        <p className="m-0 flex flex-wrap items-center gap-3 text-sm text-danger-dark">
          โหลดข้อมูลของกำลังมาไม่สำเร็จ
          <Button type="button" size="sm" variant="secondary" onClick={() => query.refetch()}>ลองอีกครั้ง</Button>
        </p>
      </Panel>
    );
  }
  if (!data || data.irs.length === 0) return null;

  const columns = (ir) => [
    { key: 'product', header: 'สินค้า', render: (r) => <b className="text-sm">{r.product}</b> },
    { key: 'lot', header: 'ล็อต', render: (r) => <span className="text-sm">{r.waiting ? 'ส่วนที่ยังไม่จัดรอบนำเข้า' : lotNote(r)}</span> },
    { key: 'qty', header: 'จำนวน', render: (r) => (
      <span className="flex flex-col tabular-nums">
        <b>{r.waiting ? `${formatQty(r.remainingQty)} ${r.unit ?? ''}` : lotQtyText(r)}</b>
        {!r.waiting && lotShortfall(r) ? <small className="text-danger-dark">{lotShortfall(r)}</small> : null}
      </span>
    ) },
    { key: 'status', header: 'สถานะ', render: (r) => (r.waiting ? <StatusBadge tone="warning">รอจัดรอบนำเข้า</StatusBadge> : <StatusBadge tone={stepTone(r.step)}>{stepLabel(r.step)}</StatusBadge>) },
    { key: 'when', header: 'กำหนด', render: (r) => (r.waiting ? <span className="text-xs text-text-muted">ยังไม่มีกำหนด</span> : <span className="text-sm">{lotWhen(r)}</span>) },
    { key: 'open', header: '', render: (r) => (r.waiting ? null : <Button type="button" size="sm" variant="secondary" onClick={() => setOpen({ ir, lot: r })} data-testid={`incoming-open-${r.lotId}`}>ดู</Button>) },
  ];
  const renderCard = (ir, r) => (
    <div className="flex items-start justify-between gap-3 rounded-md border border-border bg-surface p-3" data-testid={r.waiting ? 'incoming-waiting' : 'incoming-lot'}>
      <span className="flex min-w-0 flex-col gap-0.5">
        <b className="text-sm">{r.product}</b>
        <small className="text-text-muted">{r.waiting ? 'รอจัดรอบนำเข้า' : `${lotNote(r)} · ${stepLabel(r.step)}`}</small>
        <small className="text-text-muted">{r.waiting ? 'ยังไม่มีกำหนด' : lotWhen(r)}</small>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1 text-right">
        <b className="tabular-nums">{r.waiting ? `${formatQty(r.remainingQty)} ${r.unit ?? ''}` : lotQtyText(r)}</b>
        {!r.waiting && lotShortfall(r) ? <small className="text-danger-dark">{lotShortfall(r)}</small> : null}
        {r.waiting ? null : <Button type="button" size="sm" variant="secondary" onClick={() => setOpen({ ir, lot: r })} data-testid={`incoming-open-${r.lotId}`}>ดู</Button>}
      </span>
    </div>
  );

  const unlinked = data.unlinked?.length > 0 && (
        <div role="alert" className="mb-3 rounded-md border border-warning-border bg-warning-bg-soft p-3 text-sm text-text" data-testid="incoming-unlinked">
          <b>สินค้าเหล่านี้อยู่ใน IR แต่ไม่อยู่ในรายการของงาน จึงยังส่งมอบครบไม่ได้</b>
          <ul className="my-1 pl-5">
            {data.unlinked.map((g, i) => <li key={i}>{g.product} {formatQty(g.qty)}{g.unit ? ` ${g.unit}` : ''} ({g.docNumber})</li>)}
          </ul>
          สินค้านี้ถูกพักไว้ ยังส่งมอบครบไม่ได้ — ติดต่อฝ่ายนำเข้าหรือผู้ดูแลระบบ (ฝ่ายขายดูได้อย่างเดียว)
        </div>
      
  );
  const renderIr = (ir) => {
          const rows = [...ir.lots, ...ir.waiting.map((w, i) => ({ ...w, waiting: true, lotId: `w${i}` }))];
          const pct = ir.ordered ? Math.min(100, Math.round((Number(ir.received) / Number(ir.ordered)) * 100)) : null;
    return (
            <section key={ir.importRequestId} className="flex flex-col gap-2" data-testid={`incoming-ir-${ir.importRequestId}`}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <b className="text-sm">{ir.factoryName} · <code>{ir.docNumber}</code></b>
                {ir.ordered != null ? <span className="text-xs text-text-muted">ถึงโกดัง {formatQty(ir.received)} / {formatQty(ir.ordered)} {ir.unit ?? ''}{Number(ir.notDelivered) > 0 ? ` · ไม่ได้รับของ ${formatQty(ir.notDelivered)}` : ''}</span> : null}
              </div>
              {pct != null ? (
                <div className="h-2 overflow-hidden rounded-full bg-surface-subtle" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`ถึงโกดัง ${pct}%`}>
                  <div className="h-full bg-success" style={{ width: `${pct}%` }} />
                </div>
              ) : null}
              {phone && rows.length > 0 ? (
                <PhoneCard>
                  <div className={PHONE_PAD}>
                    <small className="text-sm text-text-muted">{[...new Set(rows.map((r) => r.product))].join(', ')} · สั่ง {formatQty(ir.ordered)} {ir.unit ?? ''}{ir.lots.length > 1 ? ` · แบ่ง ${ir.lots.length} ล็อต` : ''}</small>
                  </div>
                  {rows.map((r) => {
                    const pill = r.waiting ? { tone: 'warn', text: 'รอจัดรอบนำเข้า' } : { tone: PILL_TONE[stepTone(r.step)], text: r.step === 'RECEIVED' ? 'ถึงโกดัง ✓' : stepLabel(r.step) };
                    const body = (
                      <>
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <b className="text-lg">{r.waiting ? 'ส่วนที่ยังไม่จัดรอบนำเข้า' : lotNote(r)} · {r.waiting ? `${formatQty(r.remainingQty)} ${r.unit ?? ''}` : lotQtyText(r)}</b>
                          <small className="text-sm text-text-muted">{r.waiting ? 'ยังไม่มีกำหนด · ฝ่ายนำเข้ายังไม่จัดรอบนำเข้า' : [r.vessel && r.step !== 'RECEIVED' ? `เรือ ${r.vessel}` : null, lotWhen(r)].filter(Boolean).join(' · ')}</small>
                          {!r.waiting && lotShortfall(r) ? <small className="text-sm text-danger-dark">{lotShortfall(r)}</small> : null}
                        </span>
                        <PhonePill tone={pill.tone}>{pill.text}</PhonePill>
                      </>
                    );
                    const cls = 'flex min-h-14 w-full items-center gap-3 border-0 border-t border-solid border-border-subtle px-4 py-2.5 text-left text-text';
                    return r.waiting
                      ? <div key={r.lotId} className={cls} data-testid="incoming-waiting">{body}</div>
                      : <button key={r.lotId} type="button" onClick={() => setOpen({ ir, lot: r })} className={`${cls} cursor-pointer border-x-0 border-b-0 bg-transparent font-[inherit]`} data-testid={`incoming-open-${r.lotId}`}>{body}</button>;
                  })}
                </PhoneCard>
              ) : (
              <DataTable columns={columns(ir)} rows={rows} getRowKey={(r) => r.lotId} gridClassName={INCOMING_GRID} mobileCard={(r) => renderCard(ir, r)}
                emptyState={Number(ir.notDelivered) > 0
                  ? { icon: 'triangleAlert', title: ir.ordered == null ? 'ไม่ได้รับของ' : `ไม่ได้รับของ ${formatQty(ir.notDelivered)} ${ir.unit ?? ''}`.trim() }
                  : { icon: 'check', title: 'ยังไม่มีล็อต' }} />
              )}
            </section>
          );
  };

  const lots = data.irs.flatMap((ir) => ir.lots);
  const progress = lots.length === 0 ? 'ยังไม่เริ่ม' : lots.every((l) => l.step === 'RECEIVED') && data.irs.every((ir) => ir.waiting.length === 0) ? 'ถึงโกดังครบแล้ว' : 'กำลังดำเนินการ';
  const fold = (node) => (collapsed ? (
    <details className="group overflow-hidden rounded-md border border-border bg-surface" data-testid="incoming-fold">
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 px-4 py-2 [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 flex-1 flex-col">
          <b className="text-base">นำเข้า · ติดตามของจากโรงงาน</b>
          <small className="text-xs text-text-muted">{IMPORT_STEPS.length} ขั้นตอน · {progress}</small>
        </span>
        <Icon name="chevronDown" size={18} className="transition-transform group-open:rotate-180" />
      </summary>
      <div className="border-t border-border-subtle p-3">{node}</div>
    </details>
  ) : node);
  // M10: on a phone each IR is one row (นำเข้าสินค้า); its lots open under it.
  if (phone) {
    return fold(
      <section className="flex flex-col gap-2" data-testid="incoming-panel" aria-label="นำเข้าสินค้า">
        <h2 className="m-0 px-1 text-[0.8125rem] font-bold text-text-secondary">นำเข้าสินค้า</h2>
        {unlinked}
        <ul className="m-0 list-none divide-y divide-border-subtle overflow-hidden rounded-md border border-border bg-surface p-0">
          {data.irs.map((ir) => {
            const behind = ir.lots.filter((l) => l.step !== 'RECEIVED').sort((x, y) => importStepIndex(x.step) - importStepIndex(y.step))[0];
            const arrived = ir.lots.length > 0 && !behind && ir.waiting.length === 0;
            const status = arrived ? 'สินค้าถึงโกดังแล้ว' : behind ? stepLabel(behind.step) : 'รอจัดรอบนำเข้า';
            return (
              <li key={ir.importRequestId}>
                <details data-testid={`incoming-row-${ir.importRequestId}`}>
                  <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-4 py-2 [&::-webkit-details-marker]:hidden">
                    <span className="flex min-w-0 flex-1 flex-col">
                      <b className="text-base">ใบขอซื้อ <span className="font-mono">{ir.docNumber}</span></b>
                      <small className="text-xs text-text-muted">{ir.factoryName} · {status}</small>
                    </span>
                    <PhonePill tone={arrived ? 'ok' : PILL_TONE[behind ? stepTone(behind.step) : 'warning']}>{arrived ? 'ถึงโกดัง' : status}</PhonePill>
                    <Icon name="chevronRight" size={18} />
                  </summary>
                  <div className="px-3 pb-3">{renderIr(ir)}</div>
                </details>
              </li>
            );
          })}
        </ul>
        {open ? <LotSheet ticketId={ticketId} ir={open.ir} lot={open.lot} wantedBy={data.wantedBy} canMessage={canMessage} showToast={showToast} onClose={() => setOpen(null)} /> : null}
      </section>,
    );
  }

  return fold(
    <Panel title="ของกำลังมา" data-testid="incoming-panel">
      <p className="m-0 mb-3 text-sm text-text-muted" data-testid="incoming-total">
        {data.totalUnit ? <>ถึงโกดังแล้ว <b className="text-text">{formatQty(data.totalReceived)} / {formatQty(data.totalOrdered)}</b> {data.totalUnit} · </> : null}
        ฝ่ายนำเข้าเป็นผู้อัปเดต
      </p>
      {unlinked}
      <div className="flex flex-col gap-4">{data.irs.map(renderIr)}</div>
      {open ? <LotSheet ticketId={ticketId} ir={open.ir} lot={open.lot} wantedBy={data.wantedBy} canMessage={canMessage} showToast={showToast} onClose={() => setOpen(null)} /> : null}
    </Panel>,
  );
}
