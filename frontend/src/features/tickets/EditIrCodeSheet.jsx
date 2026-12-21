import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { Button } from '../../components/common/Button.jsx';
import { DialogCallout } from '../../components/common/DocumentDialogParts.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { SafeForm } from '../../components/common/SafeForm.jsx';
import { formatThaiDate } from '../../utils/format.js';
import { IrLineCodeField } from './IrLineCodeField.jsx';

/**
 * Board KC1: import, Sales Support or the CEO corrects the product code of one line on an IR that is out. Same IR number,
 * step and rounds; the server keeps who, when and the old code. `line` = { id, code, codeMissing, name, size, seq }.
 * `emailSentAt`: the order email already went, so the factory still holds the old PDF. `noProject`: that order has no email here.
 */
export function EditIrCodeSheet({ line, docNumber, issued = true, emailSentAt = null, noProject = false, onClose, onSaved, showToast }) {
  const queryClient = useQueryClient();
  const [code, setCode] = useState(line.codeMissing ? '' : line.code);
  const input = useRef(null);
  const save = useMutation({
    mutationFn: () => api.storedImportRequests.correctCode(line.id, code.trim()),
    onSuccess: ({ emailUpdated }) => {
      // Every list that prints the code: this deal's IRs, the rounds and waiting IRs, and the deal pages.
      ['importRequests', 'importDeal', 'shipmentRounds', 'tickets', 'myIncoming'].forEach((key) => queryClient.invalidateQueries({ queryKey: [key] }));
      if (emailSentAt) showToast?.('success', 'บันทึกรหัสแล้ว อย่าลืมส่ง PDF ใหม่ให้โรงงาน');
      else if (emailUpdated === false) showToast?.('error', 'บันทึกรหัสแล้ว แต่ร่างอีเมลสั่งซื้อเคยถูกแก้เอง จึงยังเป็นรหัสเดิม กรุณาแก้ในร่างอีเมลก่อนส่ง');
      else showToast?.('success', 'บันทึกรหัสแล้ว');
      onSaved?.();
      onClose();
    },
    onError: (e) => showToast?.('error', e?.message ?? 'บันทึกรหัสไม่สำเร็จ'),
  });
  const unchanged = !line.codeMissing && code.trim() === line.code;
  return (
    <Modal title={line.codeMissing ? 'ใส่รหัสสินค้า' : 'แก้รหัสสินค้า'} subtitle={[docNumber, line.seq ? `รายการที่ ${line.seq}` : null].filter(Boolean).join(' · ')}
      onClose={onClose} initialFocusRef={input} testId="edit-ir-code"
      footer={(
        <>
          <Button type="button" variant="secondary" onClick={onClose}>ยกเลิก</Button>
          <Button type="submit" form="edit-ir-code-form" variant="primary" disabled={!code.trim() || unchanged || save.isPending} data-testid="edit-ir-code-save">บันทึกรหัส</Button>
        </>
      )}>
      <SafeForm id="edit-ir-code-form" className="flex flex-col gap-4" onSubmit={() => save.mutate()}>
        <div>
          <strong className="block text-md">{line.name || line.code}</strong>
          {line.detail ? <span className="text-sm text-text-muted">{line.detail}</span> : null}
        </div>
        <IrLineCodeField id="edit-ir-code-input" value={code} onChange={setCode} seed={line.model || line.code} size={line.size} inputRef={input} testId="edit-ir-code-input" />
        {!issued ? null : noProject ? (
          <DialogCallout tone="warn">ถ้าส่งใบขอซื้อให้โรงงานไปแล้ว บันทึกแล้วต้องส่ง PDF ใหม่ให้โรงงานเอง</DialogCallout>
        ) : emailSentAt ? (
          <DialogCallout tone="warn" testId="edit-ir-code-resend">
            <b>ส่งอีเมลสั่งซื้อไปแล้วเมื่อ {formatThaiDate(emailSentAt)}</b> โรงงานยังถือใบที่เป็นรหัสเดิม บันทึกแล้วต้องส่ง PDF ใหม่ให้โรงงานเอง
          </DialogCallout>
        ) : (
          <DialogCallout tone="info">ยังไม่ได้ส่งอีเมลสั่งซื้อ PDF และร่างอีเมลจะใช้รหัสใหม่ทันที</DialogCallout>
        )}
      </SafeForm>
    </Modal>
  );
}
