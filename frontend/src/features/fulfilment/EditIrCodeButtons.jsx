import { useState } from 'react';
import { Button } from '../../components/common/Button.jsx';
import { EditIrCodeSheet } from '../tickets/EditIrCodeSheet.jsx';
import { formatQty } from './shipmentRounds.js';

/** An order with no งาน has no page of its own, so its product codes are corrected where the order is listed: one button per
 * line. `lines` = the waiting lines or the lots of one IR ({ itemId, code, model, brand, size, unit, qty|remainingQty }). */
export function EditIrCodeButtons({ lines, docNumber, hidden = false, showToast }) {
  const [editing, setEditing] = useState(null);
  if (hidden) return null;
  return (
    <>
      {lines.map((l) => (
        <Button key={l.itemId} type="button" size="sm" variant="secondary" className="max-w-full whitespace-normal text-left" onClick={() => setEditing(l)} data-testid={`ir-code-edit-${l.itemId}`}>
          แก้รหัส{lines.length > 1 ? ` ${l.code}` : ''}
        </Button>
      ))}
      {editing ? (
        <EditIrCodeSheet noProject docNumber={docNumber} showToast={showToast} onClose={() => setEditing(null)}
          line={{ id: editing.itemId, code: editing.code, model: editing.model, size: editing.size,
            name: [editing.brand, editing.model].filter(Boolean).join(' ') || editing.code,
            detail: [editing.size, `${formatQty(editing.itemQty ?? editing.qty ?? editing.remainingQty)} ${editing.unit ?? ''}`.trim()].filter(Boolean).join(' · ') }} />
      ) : null}
    </>
  );
}
