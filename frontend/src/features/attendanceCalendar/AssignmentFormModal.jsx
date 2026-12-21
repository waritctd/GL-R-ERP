import { useState } from 'react';
import { Button } from '../../components/common/Button.jsx';
import { FormField } from '../../components/common/FormField.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { SafeForm } from '../../components/common/SafeForm.jsx';
import { todayIso } from './dateHelpers.js';
import { SCOPE_TYPES, scopeIdLabel } from './scopeTypes.js';
import { ThaiDateInput } from '../../components/common/ThaiDateInput.jsx';
import { PhoneOption } from '../../components/common/phone.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';

/** Create modal for one hr.work_schedule_assignment row. */
export function AssignmentFormModal({ schedules, busy, formError, onClose, onSubmit }) {
  const isMobile = useIsMobile();
  const [scopeType, setScopeType] = useState('EMPLOYEE');
  const [scopeId, setScopeId] = useState('');
  const [workScheduleId, setWorkScheduleId] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState(todayIso());
  const [effectiveTo, setEffectiveTo] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});

  const today = todayIso();

  function handleSubmit(event) {
    event.preventDefault();
    const errors = {};
    if (!scopeId || Number.isNaN(Number(scopeId))) errors.scopeId = `กรุณาระบุ${scopeIdLabel(scopeType)}`;
    if (!workScheduleId) errors.workScheduleId = 'กรุณาเลือกตารางเวลาทำงาน';
    if (!effectiveFrom) {
      errors.effectiveFrom = 'กรุณาระบุวันที่เริ่มมีผล';
    } else if (effectiveFrom < today) {
      // Client-side echo of WorkScheduleAssignmentAdminService#create's own rule — same reasoning as
      // HolidayFormModal's 500-char echo: catch the obvious case before the round trip, but the server's own message
      // (via `formError`, on a 400 that slips past this) is what's actually authoritative.
      errors.effectiveFrom = `ไม่สามารถกำหนดวันที่เริ่มมีผลย้อนหลังได้ (ต้องไม่ก่อนวันที่ ${today})`;
    }
    if (effectiveTo && effectiveFrom && effectiveTo < effectiveFrom) {
      errors.effectiveTo = 'วันที่สิ้นสุดต้องไม่มาก่อนวันที่เริ่มมีผล';
    }
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    onSubmit({
      scopeType,
      scopeId: Number(scopeId),
      workScheduleId: Number(workScheduleId),
      effectiveFrom,
      effectiveTo: effectiveTo || null,
    });
  }

  return (
    <Modal
      title={isMobile ? 'มอบหมายตารางงาน' : 'มอบหมายตารางเวลาทำงาน'}
      onClose={busy ? undefined : onClose}
      footer={(
        <>
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>ยกเลิก</Button>
          <Button type="submit" form="assignment-form" variant="primary" disabled={busy}>
            {busy ? 'กำลังบันทึก...' : 'บันทึก'}
          </Button>
        </>
      )}
    >
      <SafeForm id="assignment-form" onSubmit={handleSubmit} className="grid gap-3.5">
        {isMobile ? (
          <div role="radiogroup" aria-label="ขอบเขต" className="grid gap-2">
            <span className="text-sm font-bold text-text-secondary">ขอบเขต <span className="font-normal text-text-muted">(จำเป็น)</span></span>
            {SCOPE_TYPES.map((entry) => (
              <PhoneOption key={entry.value} selected={scopeType === entry.value} onSelect={() => setScopeType(entry.value)} title={entry.label} hint={`ลำดับความสำคัญ ${entry.precedence}`} />
            ))}
          </div>
        ) : (
        <FormField phoneMarks="paren" label="ขอบเขต" htmlFor="assignment-scope-type" required>
          <select
            id="assignment-scope-type"
            value={scopeType}
            onChange={(event) => setScopeType(event.target.value)}
          >
            {SCOPE_TYPES.map((entry) => (
              <option key={entry.value} value={entry.value}>{entry.label}</option>
            ))}
          </select>
        </FormField>
        )}

        <FormField phoneMarks="paren" label={scopeIdLabel(scopeType)} htmlFor="assignment-scope-id" requiredNote="เปลี่ยนตามขอบเขต: รหัสแผนก / รหัสฝ่าย" error={fieldErrors.scopeId} required>
          <input
            id="assignment-scope-id"
            type="number"
            min="1"
            value={scopeId}
            onChange={(event) => setScopeId(event.target.value)}
          />
        </FormField>

        <FormField phoneMarks="paren" label="ตารางเวลาทำงาน" htmlFor="assignment-schedule" error={fieldErrors.workScheduleId} required>
          <select
            id="assignment-schedule"
            value={workScheduleId}
            onChange={(event) => setWorkScheduleId(event.target.value)}
          >
            <option value="">— เลือกตารางเวลาทำงาน —</option>
            {(schedules ?? []).map((schedule) => (
              <option key={schedule.workScheduleId} value={schedule.workScheduleId}>
                {schedule.code} — {schedule.nameTh}
              </option>
            ))}
          </select>
        </FormField>

        <FormField phoneMarks="paren" label="วันที่เริ่มมีผล" htmlFor="assignment-from" requiredNote="ย้อนหลังไม่ได้" error={fieldErrors.effectiveFrom} required>
          <ThaiDateInput
            id="assignment-from"
            min={today}
            value={effectiveFrom}
            onChange={(event) => setEffectiveFrom(event.target.value)}
          />
        </FormField>

        <FormField phoneMarks="paren"
          label="วันที่สิ้นสุด (ไม่บังคับ)"
          htmlFor="assignment-to"
          error={fieldErrors.effectiveTo}
          hint={isMobile ? 'เว้นว่างไว้ถ้ายังไม่กำหนด วันนี้ยังนับเป็นวันที่มีผล (รวมวันสิ้นสุด)' : 'เว้นว่างไว้หากยังไม่กำหนดวันสิ้นสุด — วันนี้ยังนับเป็นวันที่มีผล (inclusive)'}
        >
          <ThaiDateInput
            id="assignment-to"
            min={effectiveFrom || today}
            value={effectiveTo}
            onChange={(event) => setEffectiveTo(event.target.value)}
          />
        </FormField>

        {isMobile ? <p className="m-0 text-sm text-text-muted">ถ้ามีรายการเดิมที่ยังมีผลในขอบเขตเดียวกัน ระบบจะปิดรายการเดิมให้อัตโนมัติ</p> : null}

        {formError ? (
          <p role="alert" className="m-0 rounded-md border border-danger-border bg-surface p-3 text-xs font-bold text-danger">
            {formError}
          </p>
        ) : null}
      </SafeForm>
    </Modal>
  );
}
