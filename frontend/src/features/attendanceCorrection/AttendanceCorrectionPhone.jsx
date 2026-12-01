import { Button } from '../../components/common/Button.jsx';
import { PILL_TONE, PhoneCard, PhoneChips, PhonePill, PhoneRow, PhoneSection } from '../../components/common/phone.jsx';
import { attendanceCorrectionStatusLabel } from '../../utils/format.js';

// Phone (≤720px) request list: "คำขอแก้ไขเวลาของฉัน" on M93, the review list on H13. Same actions as the table.

const STATUS_CHIPS = [
  { id: '', label: 'ทุกสถานะ' },
  { id: 'SUBMITTED', label: 'รอ CEO' },
  { id: 'APPROVED', label: 'อนุมัติแล้ว' },
];

const TYPE_LABELS = {
  CHECK_IN: 'เวลาสแกนเข้างาน',
  CHECK_OUT: 'เวลาสแกนออกงาน',
  BOTH: 'เวลาสแกนเข้าและออกงาน',
};

export function AttendanceCorrectionPhone({
  mine, requests, loading, pending, statusFilter, onStatusFilter, user, saving, onApprove, onReject, onCancel, formatWorkDate, formatTime,
}) {
  return (
    <PhoneSection title={mine ? 'คำขอแก้ไขเวลาของฉัน' : 'คำขอแก้ไขเวลาเข้า-ออกงาน'} meta={!mine && pending > 0 ? `รอพิจารณา ${pending}` : null}>
      {mine ? null : <p className="m-0 px-1 text-sm text-text-muted">พิจารณาคำขอแก้ไขเวลาเข้า-ออกงานของพนักงาน — CEO เป็นผู้อนุมัติ</p>}
      {mine ? null : <PhoneChips label="กรองตามสถานะ" items={STATUS_CHIPS} value={statusFilter} onChange={onStatusFilter} />}
      <PhoneCard>
        {loading ? <PhoneRow title="กำลังโหลดคำขอแก้ไขเวลา" />
          : requests.length === 0 ? <PhoneRow title="ยังไม่มีคำขอแก้ไขเวลา" />
            : requests.map((request) => {
              const status = attendanceCorrectionStatusLabel(request.status);
              const canCancel = request.status === 'SUBMITTED' && Number(request.employeeId) === Number(user.employeeId);
              const times = [request.requestedCheckIn ? `เข้า ${formatTime(request.requestedCheckIn)}` : '', request.requestedCheckOut ? `ออก ${formatTime(request.requestedCheckOut)}` : ''].filter(Boolean).join(' · ');
              const type = TYPE_LABELS[request.correctionType] || request.correctionType;
              return (
                <PhoneRow
                  key={request.id}
                  align="start"
                  title={mine ? formatWorkDate(request.workDate) : `${request.employeeName || request.employeeCode || request.employeeId} · ${formatWorkDate(request.workDate)}`}
                  lines={[
                    mine || !times ? type : `${type}: ${times}`,
                    request.reason,
                    request.reviewerNote,
                    canCancel ? (
                      <Button key="cancel" type="button" variant="secondary" size="sm" className="mt-1.5 self-start" disabled={saving} onClick={() => onCancel(request.id)}>ยกเลิกคำขอ</Button>
                    ) : null,
                    request.canReview ? (
                      <span key="review" className="mt-1.5 flex gap-2">
                        <Button type="button" variant="success" size="sm" disabled={saving} onClick={() => onApprove(request.id)}>CEO อนุมัติ</Button>
                        <Button type="button" variant="danger" size="sm" disabled={saving} onClick={() => onReject(request.id)}>ปฏิเสธ</Button>
                      </span>
                    ) : null,
                  ]}
                  trailing={<PhonePill tone={PILL_TONE[status.tone]}>{status.label}</PhonePill>}
                />
              );
            })}
      </PhoneCard>
    </PhoneSection>
  );
}
