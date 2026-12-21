import { useState } from 'react';
import { Button } from '../../components/common/Button.jsx';
import { FormField } from '../../components/common/FormField.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { SafeForm } from '../../components/common/SafeForm.jsx';
import { bangkokToday } from './factoryContactMeta.js';
import { ThaiDateInput } from '../../components/common/ThaiDateInput.jsx';
import { PHONE_BTN, PhoneCallout } from '../../components/common/phone.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';

/** CR-1 (GLA-167) R3 / R5 / R7 — "ติดต่อโรงงานแล้ว". A small dialog, not a confirm: import (or the CEO) already
 * contacted the factory outside the system and records WHEN (date, default today in Asia/Bangkok, never later
 * than today — the same zone FactoryQuoteService checks) and, optionally, a note. */
export function FactoryContactDialog({ factoryName, itemCount, pending, onCancel, onConfirm }) {
  const isMobile = useIsMobile();
  const today = bangkokToday();
  const [contactedOn, setContactedOn] = useState(today);
  const [note, setNote] = useState('');
  // A cleared date input yields '' and a typed future date is refused by the server with a 400; both are caught
  // here so the button never invites a call that cannot succeed.
  const valid = Boolean(contactedOn) && contactedOn <= today;

  function submit() {
    if (!valid || pending) return;
    const trimmed = note.trim();
    onConfirm(trimmed ? { contactedOn, note: trimmed } : { contactedOn });
  }

  const warning = 'บันทึกแล้วแก้ไขหรือยกเลิกไม่ได้ — หลังจากนี้ฝ่ายนำเข้าจึงจะกรอกราคาจากโรงงานได้';

  return (
    <Modal
      title="ติดต่อโรงงานแล้ว"
      subtitle={isMobile ? undefined : factoryName}
      closeLabel={isMobile ? 'ยกเลิก' : undefined}
      onClose={onCancel}
      testId="factory-contact-dialog"
      footer={isMobile ? (
        <Button type="button" variant="primary" className={PHONE_BTN} disabled={!valid || pending} onClick={submit}>
          {pending ? 'กำลังบันทึก…' : 'บันทึกว่าติดต่อโรงงานแล้ว'}
        </Button>
      ) : (
        <>
          <Button type="button" variant="secondary" onClick={onCancel}>ยกเลิก</Button>
          <Button type="button" variant="primary" disabled={!valid || pending} onClick={submit}>
            {pending ? 'กำลังบันทึก…' : 'ยืนยัน'}
          </Button>
        </>
      )}
    >
      <SafeForm className="grid gap-4" onSubmit={submit}>
        {isMobile ? (
          <div>
            <b className="block text-xl">บันทึกว่าติดต่อโรงงานแล้ว</b>
            <span className="text-sm text-text-muted">{factoryName}{itemCount ? ` · ${itemCount} รายการ` : ''}</span>
          </div>
        ) : null}
        <FormField
          label="วันที่ติดต่อ"
          htmlFor="pcr-contact-date"
          hint={isMobile ? 'ค่าเริ่มต้นเป็นวันนี้ เปลี่ยนได้ · เลือกวันที่หลังวันนี้ไม่ได้' : 'ค่าเริ่มต้นเป็นวันนี้ เปลี่ยนได้'}
          error={contactedOn && contactedOn > today ? 'เลือกวันที่หลังวันนี้ไม่ได้' : undefined}
        >
          <ThaiDateInput
            id="pcr-contact-date"
            max={today}
            value={contactedOn}
            onChange={(event) => setContactedOn(event.target.value)}
          />
        </FormField>
        <FormField label={isMobile ? 'หมายเหตุ' : 'หมายเหตุ (ไม่บังคับ)'} optional phoneMarks htmlFor="pcr-contact-note" hint="เช่น ติดต่อใคร ผ่านช่องทางไหน">
          <textarea
            id="pcr-contact-note"
            className="min-h-20"
            maxLength={1000}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </FormField>
        {isMobile ? <PhoneCallout tone="warn" icon="triangleAlert">{warning}</PhoneCallout> : (
          <p className="m-0 rounded-md border border-border-subtle bg-surface-subtle p-3 text-xs text-text-secondary">{warning}</p>
        )}
      </SafeForm>
    </Modal>
  );
}
