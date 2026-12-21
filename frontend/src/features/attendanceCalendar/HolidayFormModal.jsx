import { useState } from 'react';
import { Button } from '../../components/common/Button.jsx';
import { FormField } from '../../components/common/FormField.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { SafeForm } from '../../components/common/SafeForm.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { ThaiDateInput } from '../../components/common/ThaiDateInput.jsx';
import { PHONE_PAD, PhoneCallout, PhoneCard, PhoneKv } from '../../components/common/phone.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { formatThaiDate } from '../../utils/format.js';

/** Create/edit modal for one hr.holiday row. `onUseExisting` is present only for the 409 case: it lets the
 * caller offer "แก้ไขรายการเดิม" right where the conflict was discovered. */
export function HolidayFormModal({
  mode, // 'create' | 'edit'
  initialDate,
  initialNameTh,
  source,
  busy,
  formError,
  onUseExisting,
  onDelete,
  onClose,
  onSubmit,
}) {
  const [holidayDate, setHolidayDate] = useState(initialDate ?? '');
  const [nameTh, setNameTh] = useState(initialNameTh ?? '');
  const [dateError, setDateError] = useState('');
  const [nameError, setNameError] = useState('');

  const isEdit = mode === 'edit';
  const isMobile = useIsMobile();

  function handleSubmit(event) {
    event.preventDefault();
    let hasError = false;
    if (!isEdit && !holidayDate) {
      setDateError('กรุณาระบุวันที่วันหยุด');
      hasError = true;
    } else {
      setDateError('');
    }
    const trimmedName = nameTh.trim();
    if (!trimmedName) {
      setNameError('กรุณาระบุชื่อวันหยุด');
      hasError = true;
    } else if (trimmedName.length > 500) {
      // Mirrors HolidayAdminService.MAX_NAME_LENGTH — a client-side echo of the same 500-char bound the server
      // enforces, so a paste accident is caught before the round trip.
      setNameError('ชื่อวันหยุดยาวเกินไป (สูงสุด 500 ตัวอักษร)');
      hasError = true;
    } else {
      setNameError('');
    }
    if (hasError) return;
    onSubmit({ holidayDate, nameTh: trimmedName });
  }

  return (
    <Modal
      title={isEdit ? 'แก้ไขวันหยุด' : 'เพิ่มวันหยุดบริษัท'}
      subtitle={isEdit ? `วันที่ ${isMobile ? formatThaiDate(initialDate) : initialDate}` : undefined}
      onClose={busy ? undefined : onClose}
      footer={(
        <>
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>ยกเลิก</Button>
          <Button type="submit" form="holiday-form" variant="primary" disabled={busy}>
            {busy ? 'กำลังบันทึก...' : 'บันทึก'}
          </Button>
        </>
      )}
    >
      <SafeForm id="holiday-form" onSubmit={handleSubmit} className="grid gap-3.5">
        {isEdit && isMobile ? (
          <PhoneCard className={PHONE_PAD}>
            <PhoneKv label="แหล่งที่มาปัจจุบัน">{source === 'BANK' ? 'ธนาคารแห่งประเทศไทย (BANK)' : 'วันหยุดบริษัท (COMPANY)'}</PhoneKv>
          </PhoneCard>
        ) : null}
        {isEdit && !isMobile ? (
          <div>
            <span className="mb-1 block text-xs font-bold text-text-muted">แหล่งที่มาปัจจุบัน</span>
            <StatusBadge tone={source === 'BANK' ? 'info' : 'neutral'}>
              {source === 'BANK' ? 'ธนาคารแห่งประเทศไทย (BANK)' : 'วันหยุดบริษัท (COMPANY)'}
            </StatusBadge>
          </div>
        ) : null}

        <FormField phoneMarks="paren" label="วันที่" htmlFor="holiday-date" error={dateError} required>
          <ThaiDateInput
            id="holiday-date"
            value={holidayDate}
            onChange={(event) => setHolidayDate(event.target.value)}
            disabled={isEdit}
          />
        </FormField>

        <FormField phoneMarks="paren" label="ชื่อวันหยุด" htmlFor="holiday-name" requiredNote="ไม่เกิน 500 ตัวอักษร" hint={isMobile ? 'ตัวอย่างชื่อ: วันหยุดชดเชยสงกรานต์' : undefined} error={nameError} required>
          <input
            id="holiday-name"
            type="text"
            value={nameTh}
            onChange={(event) => setNameTh(event.target.value)}
            maxLength={500}
            placeholder="เช่น วันหยุดชดเชยสงกรานต์"
          />
        </FormField>

        {isEdit && isMobile && source === 'BANK' ? (
          <PhoneCallout tone="warn" icon="triangleAlert">
            การแก้ไขชื่อจะเปลี่ยนแหล่งที่มาเป็น “วันหยุดบริษัท (COMPANY)” อย่างถาวร การดึงข้อมูลจาก ธปท. ครั้งต่อไปจะไม่เขียนทับวันที่นี้อีก
          </PhoneCallout>
        ) : null}

        {formError ? (
          <div className="grid gap-2 rounded-md border border-danger-border bg-surface p-3">
            <p role="alert" className="m-0 text-xs font-bold text-danger">{formError}</p>
            {onUseExisting ? (
              <Button type="button" variant="secondary" className="justify-self-start" onClick={onUseExisting}>
                แก้ไขรายการเดิม
              </Button>
            ) : null}
          </div>
        ) : null}
        {isEdit && isMobile && onDelete ? (
          <Button type="button" variant="danger" className="min-h-12 w-full !text-danger-dark" onClick={onDelete} disabled={busy}>ลบวันหยุดนี้</Button>
        ) : null}
      </SafeForm>
    </Modal>
  );
}
