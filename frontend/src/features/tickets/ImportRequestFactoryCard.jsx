import { EditIrCodeSheet } from './EditIrCodeSheet.jsx';
import { LinkIrLineSheet } from './LinkIrLineSheet.jsx';
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button, buttonVariants } from '../../components/common/Button.jsx';
import { ConfirmDialog } from '../../components/common/ConfirmDialog.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { PHONE_BTN, PHONE_PAD, PhoneCallout, PhoneCard, PhoneKv, PhoneRow, PhoneSection } from '../../components/common/phone.jsx';
import { PhoneActionBar } from '../../components/layout/PhoneShell.jsx';
import { Link } from 'react-router-dom';
import { cn } from '../../utils/cn.js';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { importStepMeta } from '../importProgress/importSteps.js';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { addDaysIso, bangkokTodayIso, formatDateNote, formatThaiDate, formatThaiDateTime } from '../../utils/format.js';
import { FactoryProgressBar } from '../importProgress/FactoryProgressBar.jsx';
import { ThaiDateInput } from '../../components/common/ThaiDateInput.jsx';

const STATUS_LABEL = { DRAFT: 'ร่าง', ISSUED: 'ออกเลขแล้ว', SUPERSEDED: 'ถูกแทนที่แล้ว' };
const STATUS_TONE = { DRAFT: 'info', ISSUED: 'success', SUPERSEDED: 'neutral' };

// Both sentences hold whatever else is true of the deal, so neither needs the deal's state: a row
// gets its import step at issue, and the server refuses the deal-level chain from the first ISSUED
// row on (TicketRepository#hasLiveImportRequests).
// `noun`: งาน everywhere since 2026-11-17 (owner ruling: sales screens say งาน, not ดีล).
const firstDraftHint = (noun) => `ยังเป็นร่าง — ยังไม่มีขั้นนำเข้าให้เลื่อน เมื่อฝ่ายขายเจ้าของ${noun}หรือ CEO ออกเลขแล้ว จะติดตามการนำเข้ารายโรงงาน (S12–S17) แทนการเลื่อนสถานะทั้ง${noun}`;
// revise() leaves the ISSUED predecessor live until this draft is issued; issue() then supersedes
// it, carries its step forward and resets the order e-mail to unsent (ImportRequestRepository#issue).
const REVISION_DRAFT_HINT = 'ร่างฉบับแก้ไข — ฉบับที่ออกเลขแล้วยังติดตามและเลื่อนขั้นได้ตามปกติ เมื่อออกเลขฉบับนี้จะได้เลขใบขอซื้อใหม่แทนฉบับเดิม ขั้นนำเข้าปัจจุบันยกมาต่อ และต้องส่งอีเมลสั่งซื้อใหม่';

const footerDraftOf = (row) => ({
  vesselEtaNote: row.vesselEtaNote ?? '', checkedByName: row.checkedByName ?? '', checkedDate: row.checkedDate ?? '',
  approvedByName: row.approvedByName ?? '', approvedDate: row.approvedDate ?? '',
});

const itemName = (it) => [it.brand, it.model].filter(Boolean).join(' ') || it.code;
// The server fills an empty note with "สี … · ผิว …" (ImportRequestLinePrefill#buildColorSurfaceNote): that one repeats the colour and texture.
const itemNote = (it) => {
  const derived = [it.color?.trim() ? `สี ${it.color.trim()}` : null, it.texture?.trim() ? `ผิว ${it.texture.trim()}` : null].filter(Boolean).join(' · ');
  return it.note?.trim() && it.note !== derived ? it.note : null;
};
const itemDetail = (it) => [it.color, it.texture, it.size, itemNote(it)].filter(Boolean).join(' · ');

/** One line's code cell (board KC1): the code, or the tag and the series name printed in its place; then who corrected it. */
function ItemCode({ it }) {
  return (
    <span className="flex min-w-0 flex-col items-start gap-0.5" data-testid={`ir-code-cell-${it.id}`}>
      {it.codeMissing ? (
        <>
          <StatusBadge tone="warning">ยังไม่มีรหัส</StatusBadge>
          <span className="text-text-muted">ในใบพิมพ์ชื่อรุ่นแทน: {it.code}</span>
        </>
      ) : <code className="text-xs font-bold text-text [overflow-wrap:anywhere]">{it.code}</code>}
      {it.previousCode ? <span className="text-text-muted">แก้จาก {it.previousCode} · {it.codeChangedByName ?? '-'} · {formatThaiDateTime(it.codeChangedAt)}</span> : null}
    </span>
  );
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/**
 * One STORED ใบขอซื้อ row (V184, per factory) — draft or issued — as a self-contained card.
 * Used by DealFulfilmentPanel's "ใบขอซื้อรายโรงงาน" section (PR-B).
 *
 * Role shape (mirrors ImportRequestService — see its own Javadoc for the authoritative matrix):
 *   - `canFullWrite` (owning sales rep or CEO): edit the draft body/lead-time, issue, revise, delete.
 *   - `canFooterWrite` (CEO only): Checked/Approved By+date, vessel ETA.
 *   - `canSetLeadTime` (import/CEO): set lead time AFTER issue. The per-factory STEP is never advanced here: the
 *     tracker is read-only on both surfaces and the step moves on /fulfilment only (spec 2026-11-15 §7.11 item 3 —
 *     a UI narrowing; ImportRequestService's import/ceo advance gate is unchanged).
 *   - `canEmailWrite` (owning rep, CEO, or import): edit/mark-sent the order-email draft.
 * `showOrderEmail` (import's surfaces only): the order-email row; the sales deal tab omits it (owner ruling 2026-10-29).
 * Everyone who can reach this card at all may read it and download the PDF — the buttons above
 * are an affordance; the server is the authority, so a 403/409 surfaces its own Thai message.
 */
export function ImportRequestFactoryCard({
  row, ticketId, canFullWrite, canFooterWrite, canSetLeadTime, canEmailWrite, showToast,
  showInlineDownload = false, showOrderEmail = false,
  // Deal page only (redesign 2026-11-16): the "ดูอย่างเดียว" chip on a card this viewer cannot edit.
  dealNoun = 'งาน', showReadOnlyChip = false,
  // Deal tab (spec 0021): the one import status line, shown instead of the step tracker.
  statusLine = null,
  // "<customer> · <deal code>": the line under M68's question and on M67's header.
  dealLabel = null,
  // M67: the phone's own draft page (IrDraftPage) instead of the card. Same mutations and dialogs.
  page = false,
  // Where the draft's own page is, for a host that has one (the deal tab).
  pageLink = null,
}) {
  const queryClient = useQueryClient();
  const phone = useIsMobile();
  const [leadOpen, setLeadOpen] = useState(false);
  const [leadTimeDraft, setLeadTimeDraft] = useState({ min: row.leadTimeMinDays ?? '', max: row.leadTimeMaxDays ?? '' });
  const [requiredByDraft, setRequiredByDraft] = useState(row.requiredByNote ?? '');
  const [emailOpen, setEmailOpen] = useState(false);
  // PR-B REVIEW ROUND 1, B1: field names MUST be emailTo/emailSubject/emailBody — Java's UpdateEmailDraftRequest
  // has no `to`/`subject`/`body` components, so those were silently dropped by Jackson and the update's own
  // COALESCE kept the OLD value with a 200 OK and no error anywhere.
  const [emailDraft, setEmailDraft] = useState({ emailTo: row.emailTo ?? '', emailSubject: row.emailSubject ?? '', emailBody: row.emailBody ?? '' });
  const [footerOpen, setFooterOpen] = useState(false);
  // One function for the header and footer cancel, so the phone sheet drops the duplicate (Modal).
  const closeFooter = () => setFooterOpen(false);
  const [linking, setLinking] = useState(null);
  const [codeLine, setCodeLine] = useState(null);
  const [footerDraft, setFooterDraft] = useState(() => footerDraftOf(row));
  // Nit: window.confirm() replaced with the app's own ConfirmDialog pattern (see that component's own
  // Javadoc-style header — "Replaces window.confirm/window.prompt call sites").
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  // ออกเลข mints the document number and cannot be undone, so it asks first (W3-11, owner ruling 2026-10-30).
  const [issueConfirmOpen, setIssueConfirmOpen] = useState(false);

  function invalidate() {
    queryClient.invalidateQueries({ queryKey: queryKeys.storedImportRequests(ticketId) });
    // This card is rendered by BOTH the deal tab and import's own per-deal page (ImportDealPage, which reads GET
    // /api/import/deals/{id} — a different query key). A mutation from either must refresh the other, or a stale
    // step shows there until a hard reload.
    queryClient.invalidateQueries({ queryKey: queryKeys.importDeal(ticketId) });
    queryClient.invalidateQueries({ queryKey: queryKeys.ticketDetail(ticketId) });
    queryClient.invalidateQueries({ queryKey: queryKeys.ticketActions(ticketId) });
    queryClient.invalidateQueries({ queryKey: ['tickets', 'list'] });
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboardSummary() });
    queryClient.invalidateQueries({ queryKey: queryKeys.notifications() });
  }
  function onError(err) {
    showToast?.('error', err.message || 'ดำเนินการไม่สำเร็จ');
  }

  const updateBodyMutation = useMutation({
    mutationFn: (payload) => api.storedImportRequests.update(row.id, payload),
    onSuccess: () => { showToast?.('success', 'บันทึกแล้ว'); invalidate(); },
    onError,
  });
  const issueMutation = useMutation({
    mutationFn: () => api.storedImportRequests.issue(row.id, {}),
    onSuccess: () => { showToast?.('success', `ออกเลขใบขอซื้อโรงงาน ${row.factoryName} แล้ว`); invalidate(); },
    // A refused issue usually means this card is stale (issued or deleted in another session), so
    // refetch instead of leaving the same doomed button on screen.
    onError: (err) => { onError(err); invalidate(); },
  });
  const reviseMutation = useMutation({
    mutationFn: () => api.storedImportRequests.revise(row.id),
    onSuccess: () => { showToast?.('success', 'สร้างฉบับแก้ไขแล้ว'); invalidate(); },
    onError,
  });
  const deleteMutation = useMutation({
    mutationFn: () => api.storedImportRequests.deleteDraft(row.id),
    onSuccess: () => { showToast?.('success', 'ลบร่างแล้ว'); setDeleteConfirmOpen(false); invalidate(); },
    onError,
  });
  const setLeadTimeMutation = useMutation({
    mutationFn: (payload) => (row.status === 'DRAFT'
      ? api.storedImportRequests.update(row.id, payload)
      : api.storedImportRequests.setLeadTime(row.id, { leadTimeMinDays: payload.leadTimeMinDays, leadTimeMaxDays: payload.leadTimeMaxDays })),
    onSuccess: () => { showToast?.('success', 'บันทึกระยะเวลานำเข้าแล้ว'); setLeadOpen(false); invalidate(); },
    onError,
  });
  const updateEmailMutation = useMutation({
    mutationFn: (payload) => api.storedImportRequests.updateEmailDraft(row.id, payload),
    onSuccess: () => { showToast?.('success', 'บันทึกอีเมลแล้ว'); setEmailOpen(false); invalidate(); },
    onError,
  });
  const markEmailSentMutation = useMutation({
    mutationFn: () => api.storedImportRequests.markEmailSent(row.id),
    onSuccess: () => { showToast?.('success', 'บันทึกว่าส่งอีเมลแล้ว'); invalidate(); },
    onError,
  });
  const updateFooterMutation = useMutation({
    mutationFn: (payload) => api.storedImportRequests.update(row.id, payload),
    onSuccess: () => { showToast?.('success', 'บันทึกแล้ว'); setFooterOpen(false); invalidate(); },
    onError,
  });
  const downloadMutation = useMutation({
    mutationFn: (copy) => api.storedImportRequests.download(row.id, copy).then((blob) => ({ blob, copy })),
    onSuccess: ({ blob, copy }) => downloadBlob(blob, `IR-${row.docNumber ?? `draft-${row.id}`}-${row.factoryName}${copy === 'factory' ? '' : '-internal'}.pdf`),
    onError,
  });

  const saveLeadTime = () => {
    const min = leadTimeDraft.min === '' ? null : Number(leadTimeDraft.min);
    const max = leadTimeDraft.max === '' ? null : Number(leadTimeDraft.max);
    if ((min == null) !== (max == null)) {
      showToast?.('error', 'ต้องระบุระยะเวลานำเข้าทั้งค่าต่ำสุดและสูงสุดพร้อมกัน');
      return;
    }
    // Nit: a blank save must surface a VALIDATION message, not silently succeed with a "saved"
    // toast — ISSUED rows go through setLeadTime, whose Java shape (SetLeadTimeRequest) requires
    // BOTH fields non-null (@NotNull @Min(1)), and a DRAFT row's update() reads null/null as "no
    // change" (ImportRequestService#update's wantsLeadTimeChange), so neither can clear a lead time.
    if (min == null && max == null) {
      showToast?.('error', 'กรุณาระบุระยะเวลานำเข้า (วัน) ทั้งค่าต่ำสุดและสูงสุด');
      return;
    }
    // Nit: both branches of this used to build the identical payload — the actual DRAFT/ISSUED branching already
    // lives in setLeadTimeMutation's own mutationFn (update() vs setLeadTime()), so restating it here as a ternary
    // with two identical arms was dead branching.
    setLeadTimeMutation.mutate({ leadTimeMinDays: min, leadTimeMaxDays: max });
  };

  const isDraft = row.status === 'DRAFT';
  const isIssued = row.status === 'ISSUED';
  // revise() only runs on an ISSUED row and leaves it ISSUED, so a draft above v1 always sits beside
  // a predecessor that is still being advanced (ImportRequestService#revise).
  const isRevisionDraft = isDraft && row.version > 1;
  // IrLineCodeService#correct: the import-step people on any live row; whoever may issue it also while it is a draft.
  const canFixCode = canSetLeadTime || (isDraft && canFullWrite);
  const missingCodes = row.items.filter((it) => it.codeMissing).length;
  const codeButton = (it, className) => (canFixCode ? (
    <Button type="button" size="sm" variant={it.codeMissing ? 'primary' : 'secondary'} className={cn('whitespace-nowrap', className)} onClick={() => setCodeLine(it)} data-testid={`ir-code-edit-${it.id}`}>
      {it.codeMissing ? 'ใส่รหัส' : 'แก้รหัส'}
    </Button>
  ) : null);

  // Yang-style compact card (feat/import-panel-yang-visual, frontend-only visual port): the document-heavy /
  // secondary controls below are grouped into a collapsed-by-default <details> so the default view reads as
  // factory name → progress bar → email action, matching Yang's FactoryImportProgressPanel.
  const documentDetails = (
    <details className="rounded-md border border-border-subtle open:bg-surface-muted" data-testid={`ir-details-${row.id}`}>
      <summary className="cursor-pointer select-none rounded-md px-3 py-2 mobile:py-3.5 text-xs font-bold text-text-secondary hover:bg-surface-muted hover:text-text">
        รายละเอียดใบขอซื้อ (เอกสาร/PDF)
      </summary>
      <div className="flex flex-col gap-3 border-t border-border-subtle p-3">
        <div className="flex flex-wrap gap-1.5">
          {isDraft && canFullWrite ? (
            <Button type="button" size="sm" variant="danger" disabled={deleteMutation.isPending}
              onClick={() => setDeleteConfirmOpen(true)} data-testid={`ir-delete-${row.id}`}>
              ลบร่าง
            </Button>
          ) : null}
          {isIssued && canFullWrite && row.importStep !== 'RECEIVED' ? (
            <Button type="button" size="sm" variant="secondary" disabled={reviseMutation.isPending}
              onClick={() => reviseMutation.mutate()} data-testid={`ir-revise-${row.id}`}>
              ออกฉบับแก้ไข
            </Button>
          ) : null}
          <Button type="button" size="sm" variant="secondary" disabled={downloadMutation.isPending}
            onClick={() => downloadMutation.mutate(undefined)} data-testid={`ir-download-internal-${row.id}`}>
            PDF (ภายใน)
          </Button>
          <Button type="button" size="sm" variant="secondary" disabled={downloadMutation.isPending}
            onClick={() => downloadMutation.mutate('factory')} data-testid={`ir-download-factory-${row.id}`}>
            PDF (ให้โรงงาน)
          </Button>
        </div>

        {/* เนื้อหา (draft body): lead time + required-by, editable by the owning rep/CEO only while DRAFT. Post-issue
         * the min/max here is READ-ONLY — the edit control below (import/CEO) is the one that still writes. */}
        {(() => {
          const canWriteLeadTimeNow = isDraft ? canFullWrite : canSetLeadTime;
          if (!canWriteLeadTimeNow) {
            return (
              <div className="flex flex-wrap items-center gap-3 text-xs" data-testid={`ir-lead-readonly-${row.id}`}>
                <span className="text-text-secondary">
                  {row.leadTimeMinDays != null && row.leadTimeMaxDays != null
                    ? `ระยะเวลานำเข้า ${row.leadTimeMinDays}–${row.leadTimeMaxDays} วัน`
                    : 'ยังไม่ระบุระยะเวลานำเข้า'}
                </span>
                {row.expectedArrivalFrom && row.expectedArrivalTo ? (
                  <span className="text-text-muted">
                    คาดว่าถึง {formatThaiDate(row.expectedArrivalFrom)} – {formatThaiDate(row.expectedArrivalTo)}
                  </span>
                ) : null}
              </div>
            );
          }
          if (phone) {
            return (
              <button type="button" className="inline-flex min-h-11 items-center self-start border-0 bg-transparent p-0 font-[inherit] text-phone-md font-bold text-link"
                onClick={() => setLeadOpen(true)} data-testid={`ir-lead-open-${row.id}`}>
                {row.leadTimeMinDays != null && row.leadTimeMaxDays != null ? `แก้ระยะเวลา ${row.leadTimeMinDays}–${row.leadTimeMaxDays} วัน` : 'ระบุระยะเวลานำเข้า'}
              </button>
            );
          }
          return (
            <div className="flex flex-wrap items-end gap-3 text-xs">
              <label className="flex flex-col gap-1 font-bold text-text-secondary">
                ระยะเวลานำเข้า (วัน) ต่ำสุด
                <input type="number" min="1" max="365" className="w-24"
                  value={leadTimeDraft.min}
                  onChange={(e) => setLeadTimeDraft((d) => ({ ...d, min: e.target.value }))}
                  data-testid={`ir-lead-min-${row.id}`} />
              </label>
              <label className="flex flex-col gap-1 font-bold text-text-secondary">
                สูงสุด
                <input type="number" min="1" max="365" className="w-24"
                  value={leadTimeDraft.max}
                  onChange={(e) => setLeadTimeDraft((d) => ({ ...d, max: e.target.value }))}
                  data-testid={`ir-lead-max-${row.id}`} />
              </label>
              <Button type="button" size="sm" variant="secondary" className="min-h-10" disabled={setLeadTimeMutation.isPending}
                onClick={saveLeadTime} data-testid={`ir-lead-save-${row.id}`}>
                บันทึกระยะเวลา
              </Button>
              {row.expectedArrivalFrom && row.expectedArrivalTo ? (
                <span className="text-text-muted">
                  คาดว่าถึง {formatThaiDate(row.expectedArrivalFrom)} – {formatThaiDate(row.expectedArrivalTo)}
                </span>
              ) : null}
            </div>
          );
        })()}

        {/* Nit: the CEO-only footer (checked/approved/vessel ETA) is editable from DRAFT onward — not gated on isIssued
         * — and its current status stays visible READ-ONLY to every other viewer who can reach this card, at any
         * status, rather than only once ISSUED and only the vessel ETA line. */}
        {canFooterWrite ? (
          <div className="flex flex-wrap items-center gap-2 rounded-md border border-border-subtle bg-surface-subtle p-2 text-xs">
            <strong>ท้ายฟอร์ม (CEO):</strong>
            <span className="text-text-muted">
              {row.checkedByName ? `ตรวจสอบโดย ${row.checkedByName}${row.checkedDate ? ` (${formatThaiDate(row.checkedDate)})` : ''}` : 'ยังไม่ตรวจสอบ'}
              {' · '}
              {row.approvedByName ? `อนุมัติโดย ${row.approvedByName}${row.approvedDate ? ` (${formatThaiDate(row.approvedDate)})` : ''}` : 'ยังไม่อนุมัติ'}
              {row.vesselEtaNote ? ` · กำหนดเรือเข้าโดยประมาณ: ${row.vesselEtaNote}` : ''}
            </span>
            <Button type="button" size="sm" variant="text" className="mobile:min-h-11 mobile:min-w-11" onClick={() => { setFooterDraft(footerDraftOf(row)); setFooterOpen(true); }} data-testid={`ir-footer-open-${row.id}`}>
              แก้ไข
            </Button>
          </div>
        ) : (row.checkedByName || row.approvedByName || row.vesselEtaNote) ? (
          <p className="text-2xs text-text-muted" data-testid={`ir-footer-readonly-${row.id}`}>
            {row.checkedByName ? `ตรวจสอบโดย ${row.checkedByName}${row.checkedDate ? ` (${formatThaiDate(row.checkedDate)})` : ''}` : null}
            {row.checkedByName && row.approvedByName ? ' · ' : ''}
            {row.approvedByName ? `อนุมัติโดย ${row.approvedByName}${row.approvedDate ? ` (${formatThaiDate(row.approvedDate)})` : ''}` : null}
            {(row.checkedByName || row.approvedByName) && row.vesselEtaNote ? ' · ' : ''}
            {row.vesselEtaNote ? `กำหนดเรือเข้าโดยประมาณ: ${row.vesselEtaNote}` : null}
          </p>
        ) : null}
      </div>
    </details>
  );

  // v# · status · doc number — the quiet identity line of this stored row. For an ISSUED row it is handed to the
  // progress bar (which owns the header line: name → step → ETA → last update); for a DRAFT row there is no bar,
  // so it renders after the name in the card's own header below.
  const docMeta = (
    <>
      <span className="text-2xs text-text-muted">v{row.version}</span>
      <StatusBadge tone={STATUS_TONE[row.status]}>{STATUS_LABEL[row.status] ?? row.status}</StatusBadge>
      {row.docNumber ? <code className="text-2xs text-text-muted">{row.docNumber}</code> : null}
      {missingCodes > 0 ? <StatusBadge tone="warning">{missingCodes} รายการยังไม่มีรหัส</StatusBadge> : null}
      {/* Drawing a-deal-ship: the card says ดูอย่างเดียว only when it offers this viewer nothing to edit — the same
          conditions the controls below render on (ออกฉบับแก้ไข, the post-issue lead-time editor, the CEO footer, the
          order e-mail). */}
      {showReadOnlyChip && isIssued && !(
        (canFullWrite && row.importStep !== 'RECEIVED') || canSetLeadTime || canFooterWrite || (showOrderEmail && canEmailWrite)
      ) ? <StatusBadge tone="neutral">ดูอย่างเดียว</StatusBadge> : null}
    </>
  );

  const emailSaveButton = !row.emailSentAt ? (
    <Button type="button" variant="secondary" disabled={updateEmailMutation.isPending}
      onClick={() => updateEmailMutation.mutate(emailDraft)} data-testid={`ir-email-save-${row.id}`}>
      บันทึก
    </Button>
  ) : null; // hidden once sent: ImportRequestService#updateEmailDraft 409s after emailSentAt, so an enabled save would imply a refused edit
  const emailCopyButton = (
    <Button type="button" variant="secondary"
      onClick={async () => {
        try { await navigator.clipboard.writeText(emailDraft.emailBody ?? ''); showToast?.('success', 'คัดลอกข้อความอีเมลแล้ว'); }
        catch { showToast?.('error', 'คัดลอกไม่สำเร็จ — เลือกข้อความแล้วคัดลอกเอง'); }
      }}>
      คัดลอกข้อความ
    </Button>
  );
  const emailSentButton = !row.emailSentAt && canEmailWrite ? (
    <Button type="button" variant="primary" disabled={markEmailSentMutation.isPending}
      onClick={() => markEmailSentMutation.mutate()} data-testid={`ir-email-mark-sent-${row.id}`}>
      ส่งแล้ว
    </Button>
  ) : null;

  const dialogs = (
    <>
      {linking ? <LinkIrLineSheet ticketId={ticketId} line={linking} showToast={showToast} onClose={() => setLinking(null)} onLinked={invalidate} /> : null}

      {codeLine ? (
        <EditIrCodeSheet line={{ ...codeLine, name: itemName(codeLine), detail: [itemDetail(codeLine), `${Number(codeLine.qty).toLocaleString('en-US')} ${codeLine.unit ?? ''}`.trim()].filter(Boolean).join(' · ') }}
          docNumber={row.docNumber ?? row.factoryName} issued={isIssued} emailSentAt={row.emailSentAt} showToast={showToast} onClose={() => setCodeLine(null)} onSaved={invalidate} />
      ) : null}

      {leadOpen && phone ? (
        <Modal
          title="ระยะเวลานำเข้า"
          onClose={() => setLeadOpen(false)}
          testId={`ir-lead-sheet-${row.id}`}
          footer={(
            <Button type="button" variant="primary" className={PHONE_BTN} disabled={setLeadTimeMutation.isPending}
              onClick={saveLeadTime} data-testid={`ir-lead-save-${row.id}`}>
              บันทึกระยะเวลา
            </Button>
          )}
        >
          <div className="grid gap-4">
            <div>
              <p className="m-0 text-xl font-bold leading-[1.3]">{row.factoryName}</p>
              <p className="m-0 mt-1 text-md text-text-muted">
                {row.docNumber ? <code className="font-mono">{row.docNumber}</code> : null}
                {row.importStep ? <>{row.docNumber ? ' · ' : ''}{importStepMeta(row.importStep)?.s} · {importStepMeta(row.importStep)?.label}</> : null}
              </p>
            </div>
            <div className="flex gap-3">
              <label className="flex flex-1 flex-col gap-1.5 text-md font-bold text-text-secondary">
                <span>ต่ำสุด <span className="font-normal text-text-muted">(วัน)</span></span>
                <input type="number" min="1" max="365" inputMode="numeric" className="min-h-12 text-lg font-normal"
                  value={leadTimeDraft.min} onChange={(e) => setLeadTimeDraft((d) => ({ ...d, min: e.target.value }))}
                  data-testid={`ir-lead-min-${row.id}`} />
              </label>
              <label className="flex flex-1 flex-col gap-1.5 text-md font-bold text-text-secondary">
                <span>สูงสุด <span className="font-normal text-text-muted">(วัน)</span></span>
                <input type="number" min="1" max="365" inputMode="numeric" className="min-h-12 text-lg font-normal"
                  value={leadTimeDraft.max} onChange={(e) => setLeadTimeDraft((d) => ({ ...d, max: e.target.value }))}
                  data-testid={`ir-lead-max-${row.id}`} />
              </label>
            </div>
            {row.firstIssuedDate || (row.expectedArrivalFrom && row.expectedArrivalTo) ? (
              <PhoneCard className={PHONE_PAD}>
                {row.firstIssuedDate ? <PhoneKv label="ออกเลขเมื่อ">{formatThaiDate(row.firstIssuedDate)}</PhoneKv> : null}
                {row.expectedArrivalFrom && row.expectedArrivalTo ? (
                  <PhoneKv label="คาดว่าถึง">{formatThaiDate(row.expectedArrivalFrom)} – {formatThaiDate(row.expectedArrivalTo)}</PhoneKv>
                ) : null}
              </PhoneCard>
            ) : null}
            <p className="m-0 text-md text-text-muted">ระบุทั้งค่าต่ำสุดและสูงสุด (1–365 วัน) ต่ำสุดต้องไม่เกินสูงสุด</p>
          </div>
        </Modal>
      ) : null}

      {emailOpen && showOrderEmail ? (
        <Modal
          title="อีเมลสั่งซื้อ (ร่าง)"
          subtitle={phone ? [row.factoryName, row.docNumber].filter(Boolean).join(' · ') : row.factoryName}
          onClose={() => setEmailOpen(false)}
          testId={`ir-email-modal-${row.id}`}
          closeLabel="ปิด"
          footer={phone ? (
            <>
              <div className="flex gap-2 [&>*]:flex-1">{emailCopyButton}{emailSaveButton}</div>
              {emailSentButton}
            </>
          ) : (
            <>
              <Button type="button" variant="secondary" onClick={() => setEmailOpen(false)}>ปิด</Button>
              {emailSaveButton}
              {emailCopyButton}
              {emailSentButton}
            </>
          )}
        >
          <div className="grid gap-2.5">
            {phone ? (
              <ol className="m-0 pl-5 text-md text-text-muted">
                <li>คัดลอกข้อความด้านล่าง (แก้ไขได้ก่อนคัดลอก)</li>
                <li>วางในอีเมล/ช่องทางที่ใช้ส่งโรงงานเอง แล้วส่ง</li>
                <li>กลับมากด “ส่งแล้ว”</li>
              </ol>
            ) : null}
            <label className="flex flex-col gap-1 text-xs font-bold text-text-secondary">
              ถึง
              <input type="email" value={emailDraft.emailTo} disabled={Boolean(row.emailSentAt)}
                onChange={(e) => setEmailDraft((d) => ({ ...d, emailTo: e.target.value }))} />
            </label>
            <label className="flex flex-col gap-1 text-xs font-bold text-text-secondary">
              หัวข้อ
              <input type="text" value={emailDraft.emailSubject} disabled={Boolean(row.emailSentAt)}
                onChange={(e) => setEmailDraft((d) => ({ ...d, emailSubject: e.target.value }))} />
            </label>
            <label className="flex flex-col gap-1 text-xs font-bold text-text-secondary">
              เนื้อหา
              <textarea className="form-input min-h-64 font-mono text-xs" value={emailDraft.emailBody}
                readOnly={Boolean(row.emailSentAt)}
                onChange={(e) => setEmailDraft((d) => ({ ...d, emailBody: e.target.value }))} />
            </label>
          </div>
        </Modal>
      ) : null}

      {footerOpen ? (
        <Modal
          title="ท้ายฟอร์ม (CEO เท่านั้น)"
          subtitle={row.factoryName}
          onClose={closeFooter}
          footer={(
            <>
              <Button type="button" variant="secondary" onClick={closeFooter}>ยกเลิก</Button>
              <Button type="button" variant="primary" disabled={updateFooterMutation.isPending}
                onClick={() => updateFooterMutation.mutate(footerDraft)} data-testid={`ir-footer-save-${row.id}`}>
                บันทึก
              </Button>
            </>
          )}
        >
          <div className="grid gap-2.5">
            <label className="flex flex-col gap-1 text-xs font-bold text-text-secondary">
              กำหนดเรือเข้าโดยประมาณ
              <input type="text" value={footerDraft.vesselEtaNote}
                onChange={(e) => setFooterDraft((d) => ({ ...d, vesselEtaNote: e.target.value }))} />
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="flex flex-col gap-1 text-xs font-bold text-text-secondary">
                ตรวจสอบโดย
                <input type="text" value={footerDraft.checkedByName}
                  onChange={(e) => setFooterDraft((d) => ({ ...d, checkedByName: e.target.value }))} />
              </label>
              <label className="flex flex-col gap-1 text-xs font-bold text-text-secondary">
                วันที่ตรวจสอบ
                <ThaiDateInput value={footerDraft.checkedDate ?? ''}
                  onChange={(e) => setFooterDraft((d) => ({ ...d, checkedDate: e.target.value }))} />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="flex flex-col gap-1 text-xs font-bold text-text-secondary">
                อนุมัติโดย
                <input type="text" value={footerDraft.approvedByName}
                  onChange={(e) => setFooterDraft((d) => ({ ...d, approvedByName: e.target.value }))} />
              </label>
              <label className="flex flex-col gap-1 text-xs font-bold text-text-secondary">
                วันที่อนุมัติ
                <ThaiDateInput value={footerDraft.approvedDate ?? ''}
                  onChange={(e) => setFooterDraft((d) => ({ ...d, approvedDate: e.target.value }))} />
              </label>
            </div>
          </div>
        </Modal>
      ) : null}

      <ConfirmDialog
        open={issueConfirmOpen}
        title="ยืนยันการออกเลขใบขอซื้อ"
        message={phone ? (
          <div className="grid gap-4">
            <div>
              <p className="m-0 text-xl font-bold leading-[1.3]">ออกเลขใบขอซื้อของโรงงาน {row.factoryName}?</p>
              {dealLabel ? <p className="m-0 mt-1 text-md text-text-muted">{dealLabel}</p> : null}
            </div>
            <PhoneCallout tone="warn" icon="triangleAlert">การออกเลขย้อนกลับไม่ได้ หลังออกเลขจะติดตามขั้นตอนนำเข้าได้ที่หน้า การขนส่ง</PhoneCallout>
          </div>
        ) : `ออกเลขใบขอซื้อของโรงงาน ${row.factoryName}? การออกเลขย้อนกลับไม่ได้`}
        confirmLabel="ออกเลข"
        busy={issueMutation.isPending}
        // Close first: a second click on the open dialog would send twice.
        onConfirm={() => { setIssueConfirmOpen(false); issueMutation.mutate(); }}
        onCancel={() => setIssueConfirmOpen(false)}
      />
      <ConfirmDialog
        open={deleteConfirmOpen}
        title="ลบร่างใบขอซื้อ"
        message={`ลบร่างใบขอซื้อของโรงงาน ${row.factoryName} นี้? การลบไม่สามารถย้อนกลับได้`}
        tone="danger"
        confirmLabel="ลบร่าง"
        busy={deleteMutation.isPending}
        onConfirm={() => deleteMutation.mutate()}
        onCancel={() => setDeleteConfirmOpen(false)}
      />
    </>
  );

  if (page) {
    // Before issue no arrival is stored: show what today's issue would give.
    const min = Number(leadTimeDraft.min);
    const max = Number(leadTimeDraft.max);
    const arrives = (days) => formatThaiDate(addDaysIso(bangkokTodayIso(), days));
    const footerText = [row.checkedByName ? `ตรวจสอบโดย ${row.checkedByName}` : 'ยังไม่ตรวจสอบ', row.approvedByName ? `อนุมัติโดย ${row.approvedByName}` : 'ยังไม่อนุมัติ'].join(' · ');
    const field = 'min-h-12 w-full text-base font-normal';
    return (
      <div className="flex flex-col gap-4" data-testid={`ir-draft-page-${row.id}`}>
        <div>
          <p className="m-0 text-2xl font-bold leading-[1.3]">{row.factoryName}</p>
          <p className="m-0 mt-1 flex flex-wrap items-center gap-2 text-sm text-text-muted">{docMeta}{dealLabel ? <span>{dealLabel}</span> : null}</p>
        </div>
        <div data-testid={`ir-draft-hint-${row.id}`}>
          <PhoneCallout tone="info" icon="info">{isRevisionDraft ? REVISION_DRAFT_HINT : firstDraftHint(dealNoun)}</PhoneCallout>
        </div>
        <PhoneSection title="สินค้าของโรงงานนี้" meta={`${row.items.length} รายการ`}>
          <PhoneCard>
            {row.items.map((it) => (
              <PhoneRow key={it.id} title={itemName(it)} lines={[itemDetail(it), <ItemCode key="code" it={it} />].filter(Boolean)}
                trailing={(
                  <span className="flex flex-col items-end gap-2">
                    <b className="whitespace-nowrap tabular-nums">{Number(it.qty).toLocaleString('en-US')} {it.unit ?? ''}</b>
                    {codeButton(it, 'min-h-11')}
                  </span>
                )} />
            ))}
          </PhoneCard>
        </PhoneSection>
        <PhoneSection title="เนื้อหาใบขอซื้อ">
          <PhoneCard className={`${PHONE_PAD} flex flex-col gap-3`}>
            {canFullWrite ? (
              <>
                <label className="flex flex-col gap-1.5 text-md font-bold text-text-secondary">
                  กำหนดวันที่ต้องการของ (ฉบับนี้)
                  <input type="text" className={field} value={requiredByDraft} placeholder="เช่น Within 21/5/26" data-testid={`ir-required-by-${row.id}`}
                    onChange={(e) => setRequiredByDraft(e.target.value)}
                    onBlur={() => { if (requiredByDraft !== (row.requiredByNote ?? '')) updateBodyMutation.mutate({ requiredByNote: requiredByDraft }); }} />
                </label>
                <div className="flex gap-3">
                  <label className="flex flex-1 flex-col gap-1.5 text-md font-bold text-text-secondary">
                    ระยะเวลานำเข้า ต่ำสุด (วัน)
                    <input type="number" min="1" max="365" inputMode="numeric" className={field} value={leadTimeDraft.min} data-testid={`ir-lead-min-${row.id}`}
                      onChange={(e) => setLeadTimeDraft((d) => ({ ...d, min: e.target.value }))} />
                  </label>
                  <label className="flex flex-1 flex-col justify-end gap-1.5 text-md font-bold text-text-secondary">
                    สูงสุด (วัน)
                    <input type="number" min="1" max="365" inputMode="numeric" className={field} value={leadTimeDraft.max} data-testid={`ir-lead-max-${row.id}`}
                      onChange={(e) => setLeadTimeDraft((d) => ({ ...d, max: e.target.value }))} />
                  </label>
                </div>
                {min > 0 && max >= min && max <= 365 ? <p className="m-0 text-sm text-text-muted">คาดว่าถึง {arrives(min)} – {arrives(max)} (นับจากวันออกเลข)</p> : null}
                <Button type="button" variant="secondary" className="min-h-12 w-full" disabled={setLeadTimeMutation.isPending} onClick={saveLeadTime} data-testid={`ir-lead-save-${row.id}`}>
                  บันทึกระยะเวลา
                </Button>
              </>
            ) : (
              <>
                <PhoneKv label="กำหนดวันที่ต้องการของ">{formatDateNote(row.requiredByNote) || '—'}</PhoneKv>
                <PhoneKv label="ระยะเวลานำเข้า">{row.leadTimeMinDays != null ? `${row.leadTimeMinDays}–${row.leadTimeMaxDays} วัน` : 'ยังไม่ระบุ'}</PhoneKv>
              </>
            )}
          </PhoneCard>
        </PhoneSection>
        <PhoneSection title="รายละเอียดใบขอซื้อ" meta="เอกสาร / PDF">
          <PhoneCard>
            <PhoneRow title="PDF (ภายใน)" chevron onClick={() => downloadMutation.mutate(undefined)} data-testid={`ir-download-internal-${row.id}`} />
            <PhoneRow title="PDF (ให้โรงงาน)" chevron onClick={() => downloadMutation.mutate('factory')} data-testid={`ir-download-factory-${row.id}`} />
            <PhoneRow title="ท้ายฟอร์ม (CEO)" lines={[footerText]}
              trailing={canFooterWrite ? (
                <Button type="button" variant="text" className="min-h-11" onClick={() => { setFooterDraft(footerDraftOf(row)); setFooterOpen(true); }} data-testid={`ir-footer-open-${row.id}`}>แก้ไข</Button>
              ) : null} />
          </PhoneCard>
        </PhoneSection>
        {canFullWrite ? (
          <Button type="button" variant="text" className="min-h-11 self-start text-danger" disabled={deleteMutation.isPending} onClick={() => setDeleteConfirmOpen(true)} data-testid={`ir-delete-${row.id}`}>
            ลบร่างใบขอซื้อนี้
          </Button>
        ) : null}
        {canFullWrite ? (
          <PhoneActionBar>
            <Button type="button" variant="primary" disabled={issueMutation.isPending} onClick={() => setIssueConfirmOpen(true)} data-testid={`ir-issue-${row.id}`}>
              ออกเลขใบขอซื้อ
            </Button>
            <p className="m-0 text-center text-sm text-text-muted">ออกเลขแล้วย้อนกลับไม่ได้</p>
          </PhoneActionBar>
        ) : null}
        {dialogs}
      </div>
    );
  }

  // The card is the ONE per-factory unit on both surfaces (the deal tab and import's own page), so its frame,
  // header and rhythm are defined here only: 16px padding (12px on a phone), 12px between blocks, hairline rules
  // between the supporting blocks so the tracker (header + bar) leads.
  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-md border border-border-strong bg-surface p-4 mobile:p-3" data-testid={`ir-factory-card-${row.id}`}>
      {isIssued && !statusLine ? (
        <FactoryProgressBar
          bare
          titleExtra={docMeta}
          row={{
            id: row.id, factoryName: row.factoryName, importStep: row.importStep, importStepAt: row.importStepAt,
            expectedArrivalFrom: row.expectedArrivalFrom, expectedArrivalTo: row.expectedArrivalTo,
            leadTimeMinDays: row.leadTimeMinDays, leadTimeMaxDays: row.leadTimeMaxDays,
          }}
          editable={false}
        />
      ) : (
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
          <strong className="min-w-0 text-md font-extrabold text-text [overflow-wrap:anywhere]">{row.factoryName}</strong>
          {docMeta}
        </div>
      )}
      {isIssued && statusLine ? <p className="m-0 text-sm" data-testid={`ir-status-${row.id}`}>{statusLine}</p> : null}

      {isIssued && !statusLine ? (
        <p className="m-0 text-xs text-text-muted" data-testid={`ir-step-readonly-${row.id}`}>
          ฝ่ายนำเข้าเลื่อนขั้นตอนนี้ที่หน้า การขนส่ง เท่านั้น หน้านี้แสดงผลให้เห็นตรงกัน
        </p>
      ) : null}

      {/* QA BUG-21: a DRAFT has no import step, so the tracker's slot says why instead of sitting
          empty. The wording is the same for every viewer and names no one to wait for: issuing can
          still be gated on the deposit, and the deal may be advancing on the deal-level chain.
          ออกเลข sits here rather than in the collapsed details because it is the one action that
          moves a draft forward. */}
      {isDraft ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-border-subtle pt-3">
          <p className="m-0 min-w-0 flex-1 basis-64 text-xs text-text-muted" data-testid={`ir-draft-hint-${row.id}`}>
            {isRevisionDraft ? REVISION_DRAFT_HINT : firstDraftHint(dealNoun)}
          </p>
          {canFullWrite ? (
            <Button type="button" size="sm" variant="primary" className="whitespace-nowrap" disabled={issueMutation.isPending}
              onClick={() => setIssueConfirmOpen(true)} data-testid={`ir-issue-${row.id}`}>
              ออกเลข
            </Button>
          ) : null}
        </div>
      ) : null}

      {/* Primary visible content for an ISSUED row (Yang-style compact card): the progress bar
          with its → next-step advance, plus the order-email action on its own row right below it.
          Every document-heavy control (PDF downloads, ลบร่าง/ออกฉบับแก้ไข, the lead-time editor,
          the CEO footer) lives in the collapsed-by-default details block further down. */}
      {isIssued && showOrderEmail ? (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-2 border-t border-border-subtle pt-3 text-xs">
          <strong className="text-text-secondary">อีเมลสั่งซื้อ:</strong>
          {row.emailSentAt ? (
            <StatusBadge tone="success">ส่งแล้ว {formatThaiDate(row.emailSentAt)}{row.emailSentByName ? ` · ${row.emailSentByName}` : ''}</StatusBadge>
          ) : (
            <StatusBadge tone="info">ยังไม่ได้ส่ง</StatusBadge>
          )}
          {canEmailWrite ? (
            <Button type="button" size="sm" variant="secondary" className="ml-auto whitespace-nowrap mobile:ml-0"
              onClick={() => { setEmailDraft({ emailTo: row.emailTo ?? '', emailSubject: row.emailSubject ?? '', emailBody: row.emailBody ?? '' }); setEmailOpen(true); }}
              data-testid={`ir-email-open-${row.id}`}>
              อีเมลสั่งซื้อ
            </Button>
          ) : null}
        </div>
      ) : null}

      {/* Per-factory ใบขอซื้อ download, surfaced on the import page (showInlineDownload) so import can grab each
       * factory's F-SM-001 without opening the details expander. Same download as the details block (internal copy —
       * import's working reference); both copies stay there. */}
      {showInlineDownload && isIssued ? (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-2 border-t border-border-subtle pt-3 text-xs">
          <strong className="text-text-secondary">ใบขอซื้อ (F-SM-001):</strong>
          <Button type="button" size="sm" variant="secondary" className="ml-auto whitespace-nowrap mobile:ml-0"
            disabled={downloadMutation.isPending}
            onClick={() => downloadMutation.mutate(undefined)} data-testid={`ir-download-inline-${row.id}`}>
            ดาวน์โหลด PDF
          </Button>
        </div>
      ) : null}

      {isDraft && phone && pageLink ? (
        <Link to={pageLink} className={cn(buttonVariants({ variant: 'secondary' }), 'w-full no-underline')} data-testid={`ir-open-page-${row.id}`}>เปิดร่างใบขอซื้อ</Link>
      ) : null}

      {isDraft && canFullWrite ? (
        <label className="flex flex-col gap-1 text-xs font-bold text-text-secondary">
          กำหนดวันที่ต้องการของ (ฉบับนี้)
          <input type="text" value={requiredByDraft}
            onChange={(e) => setRequiredByDraft(e.target.value)}
            onBlur={() => { if (requiredByDraft !== (row.requiredByNote ?? '')) updateBodyMutation.mutate({ requiredByNote: requiredByDraft }); }}
            placeholder="เช่น Within 21/5/26"
            data-testid={`ir-required-by-${row.id}`} />
        </label>
      ) : row.requiredByNote ? (
        <p className="m-0 text-2xs text-text-muted">กำหนดวันที่ต้องการของ: {formatDateNote(row.requiredByNote)}</p>
      ) : null}

      <div className="flex flex-col gap-1 border-t border-border-subtle pt-3 text-2xs text-text-muted">
        {row.items.map((it) => (
          <div key={it.id} className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1.4fr)_6rem_auto] items-center gap-x-4 gap-y-1 border-0 border-b border-solid border-border-subtle py-2 last:border-b-0 mobile:grid-cols-[minmax(0,1fr)_auto]">
            <span className="flex min-w-0 flex-col">
              <strong className="text-sm text-text [overflow-wrap:anywhere]">{itemName(it)}</strong>
              {itemDetail(it) ? <span>{itemDetail(it)}</span> : null}
            </span>
            <span className="min-w-0 mobile:order-3"><ItemCode it={it} /></span>
            <span className="text-right text-sm tabular-nums text-text mobile:whitespace-nowrap">{Number(it.qty).toLocaleString('en-US')} {it.unit ?? ''}</span>
            <span className="text-right empty:hidden mobile:order-4">{codeButton(it, 'mobile:min-h-11')}</span>
            {isIssued && it.ticketItemId == null ? (
              <span className="col-span-full flex flex-wrap items-center gap-2 text-warning-dark mobile:order-5" data-testid={`ir-unlinked-${it.id}`}>
                ยังไม่อยู่ในรายการของงาน
                {canSetLeadTime
                  ? <Button type="button" size="sm" variant="secondary" onClick={() => setLinking(it)} data-testid={`ir-link-${it.id}`}>ผูกกับรายการของงาน</Button>
                  : <span>· ติดต่อฝ่ายนำเข้าหรือผู้ดูแลระบบ</span>}
              </span>
            ) : null}
          </div>
        ))}
      </div>

      {documentDetails}

      {dialogs}
    </div>
  );
}
