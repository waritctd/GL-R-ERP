import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { formatQty } from '../fulfilment/shipmentRounds.js';
import { formatThaiDateTime } from '../../utils/format.js';
import { IrLineCodeField } from './IrLineCodeField.jsx';

/** "เทา · ผิวด้าน · 60x120 · 120 แผ่น" of one coverage line (IrLineCodeDto). */
export const codeLineDetail = (l) => [l.color, l.texture, l.size, l.qty == null ? null : `${formatQty(l.qty)} ${l.unit ?? ''}`.trim()].filter(Boolean).join(' · ');

function LineCard({ line, value, onChange, onAsk, asking, inputRef }) {
  const filled = Boolean(value.trim());
  return (
    <div className="flex flex-col gap-3 rounded-md border border-solid border-border p-3" data-testid={`ir-code-line-${line.ticketItemId}`}>
      <div className="flex items-start justify-between gap-3">
        <span className="min-w-0">
          <strong className="block text-md [overflow-wrap:anywhere]">{line.name}</strong>
          <span className="text-sm text-text-muted">{codeLineDetail(line)}</span>
        </span>
        {filled ? <StatusBadge tone="success">ใส่แล้ว</StatusBadge> : line.askedAt ? <StatusBadge tone="info">ถามฝ่ายนำเข้าแล้ว</StatusBadge> : null}
      </div>
      <IrLineCodeField id={`ir-code-${line.ticketItemId}`} value={value} onChange={onChange} seed={line.model} size={line.size} inputRef={inputRef} testId={`ir-code-${line.ticketItemId}`}>
        {filled ? null : line.askedAt ? <small className="text-text-muted">ถามเมื่อ {formatThaiDateTime(line.askedAt)}</small> : (
          <Button type="button" size="sm" variant="secondary" className="mobile:min-h-11" disabled={asking} onClick={onAsk} data-testid={`ir-code-ask-${line.ticketItemId}`}>ไม่รู้รหัส ถามฝ่ายนำเข้า</Button>
        )}
      </IrLineCodeField>
    </div>
  );
}

/**
 * Board KC2: the step before the create confirm. It asks only for the lines with no product code; ไม่รู้รหัส sends the line to
 * import, whose answer rings the asker. `lines` = coverage `lineCodes`; `onReady` runs once every line has a code.
 */
export function IrCodeStep({ ticketId, lines, onClose, onReady, showToast }) {
  const queryClient = useQueryClient();
  const phone = useIsMobile();
  const [open] = useState(() => new Set(lines.filter((l) => l.missing).map((l) => l.ticketItemId))); // a line filled meanwhile by import stays on screen
  const [typed, setTyped] = useState({});
  const [showRest, setShowRest] = useState(false);
  const first = useRef(null);
  const valueOf = (l) => typed[l.ticketItemId] ?? (l.missing ? '' : l.code);
  const asked = lines.filter((l) => open.has(l.ticketItemId) || l.missing);
  const rest = lines.filter((l) => !asked.includes(l));
  const left = asked.filter((l) => !valueOf(l).trim()).length;
  const changed = asked.filter((l) => valueOf(l).trim() && valueOf(l).trim() !== l.code);
  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.storedImportRequests(ticketId) });
  const onError = (e) => { showToast?.('error', e?.message ?? 'บันทึกรหัสไม่สำเร็จ'); refresh(); };

  const save = useMutation({
    mutationFn: () => (changed.length === 0 ? Promise.resolve(null)
      : api.storedImportRequests.saveLineCodes(ticketId, changed.map((l) => ({ ticketItemId: l.ticketItemId, code: valueOf(l).trim() })))),
    onError,
  });
  const saveAnd = (after) => save.mutate(undefined, { onSuccess: () => { refresh(); after(); } });
  const ask = useMutation({
    mutationFn: (id) => api.storedImportRequests.askLineCodes(ticketId, [id]),
    onSuccess: ({ lineCodes }) => {
      refresh();
      showToast?.('success', 'ส่งคำถามให้ฝ่ายนำเข้าแล้ว ใส่รหัสเมื่อไรจะมีแจ้งเตือน');
      // Nothing left for sales to do here: every open line is with import.
      if (changed.length === 0 && lineCodes.filter((l) => l.missing).every((l) => l.askedAt)) onClose();
    },
    onError,
  });
  const busy = save.isPending;

  return (
    <Modal title={phone ? 'ใส่รหัสสินค้า' : 'ใส่รหัสสินค้าก่อนออกใบขอซื้อ'}
      subtitle={left === 0 ? 'ครบทุกรายการแล้ว' : `${left} จาก ${lines.length} รายการยังไม่มีรหัส โรงงานต้องใช้รหัสนี้สั่งผลิต`}
      onClose={onClose} initialFocusRef={first} testId="ir-code-step"
      footer={(
        <>
          <Button type="button" variant="secondary" disabled={busy || changed.length === 0} data-testid="ir-code-save"
            onClick={() => saveAnd(() => { showToast?.('success', 'บันทึกรหัสแล้ว'); onClose(); })}>บันทึกไว้ก่อน</Button>
          <Button type="button" variant="primary" disabled={busy || left > 0} onClick={() => saveAnd(onReady)} data-testid="ir-code-next">
            {left > 0 ? `ต่อไป · เหลือ ${left} รายการ` : 'ต่อไป · ตรวจแล้วออก IR'}
          </Button>
        </>
      )}>
      <div className="flex flex-col gap-3">
        {asked.map((l, i) => (
          <LineCard key={l.ticketItemId} line={l} value={valueOf(l)} inputRef={i === 0 ? first : undefined}
            onChange={(v) => setTyped((t) => ({ ...t, [l.ticketItemId]: v }))}
            asking={ask.isPending} onAsk={() => ask.mutate(l.ticketItemId)} />
        ))}
        {rest.length > 0 ? (
          <div className="rounded-md bg-surface-subtle px-3 py-2 text-sm">
            <div className="flex items-center justify-between gap-3">
              <span>อีก {rest.length} รายการมีรหัสแล้ว</span>
              <Button type="button" size="sm" variant="text" className="mobile:min-h-11" aria-expanded={showRest} onClick={() => setShowRest((v) => !v)}>{showRest ? 'ซ่อน' : 'ดู'}</Button>
            </div>
            {showRest ? (
              <ul className="m-0 mt-1 list-none p-0">
                {rest.map((l) => <li key={l.ticketItemId} className="py-1"><code className="font-bold">{l.code}</code> <span className="text-text-muted">{l.name}</span></li>)}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
