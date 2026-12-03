import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { Modal } from '../../components/common/Modal.jsx';


const UPLOAD_ACCEPT = '.pdf,.png,.jpg,.jpeg';

/**
 * The one "ดาวน์โหลด PDF" sheet for a deposit notice / remaining invoice: the document itself is always in; the
 * referenced quotation and the deal's attachments are checkboxes. It starts from the server's remembered choice for
 * this document (else the quotation + every PO), SAVES the choice (PUT) and then calls `onDownload()`, which downloads
 * the PDF with the saved choice and shows its own errors. `kind` is 'deposit' | 'remaining'. `canSave` false (a viewer
 * who may not write the document: the server refuses the PUT, the choice is the owner's) shows the remembered choice
 * read-only and downloads with it.
 */
export function DocumentDownloadSheet({ kind, documentId, docNumber, ticketId, reference, onClose, onDownload, onDownloadExcel, canSave = true }) {
  const queryClient = useQueryClient();
  const remaining = kind === 'remaining';
  // The SAME key and shape as TicketDetailPage's attachment list (a plain array): the two share one cache entry.
  const attachmentsQuery = useQuery({
    queryKey: queryKeys.ticketAttachments(ticketId),
    queryFn: () => api.attachments.list(ticketId).then((r) => r.attachments ?? []),
  });
  const selectionQuery = useQuery({
    queryKey: ['bundleSelection', kind, documentId],
    // spelled out per kind (not through an alias) so the UI-reachability scan sees every call
    queryFn: () => (remaining ? api.storedRemainingInvoices.bundleSelection(documentId)
      : api.depositNotices.bundleSelection(documentId)),
    gcTime: 0,
    retry: false,
  });
  // upload order (the list comes newest first), so the sheet and the PDF follow the same oldest-first order
  const files = [...(attachmentsQuery.data ?? [])].sort((a, b) => a.id - b.id);
  const [quotation, setQuotation] = useState(true);
  const [checked, setChecked] = useState(() => new Set());
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [busyExcel, setBusyExcel] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState(null);
  const [removing, setRemoving] = useState(null); // the file id waiting for its second tap
  const [deleting, setDeleting] = useState(false);
  const selectionFailed = selectionQuery.isError;

  // Seed once, when BOTH queries have answered: the remembered / default choice, or (selection fetch failed) the
  // defaults, the quotation plus every PO. Later edits (and uploads) are the user's.
  useEffect(() => {
    if (ready || !attachmentsQuery.data || (!selectionQuery.data && !selectionFailed)) return;
    if (selectionFailed) {
      setQuotation(true);
      setChecked(new Set(attachmentsQuery.data.filter((f) => f.attachType === 'PO').map((f) => f.id)));
    } else {
      setQuotation(selectionQuery.data.quotation !== false);
      setChecked(new Set(selectionQuery.data.attachmentIds ?? []));
    }
    setReady(true);
  }, [ready, attachmentsQuery.data, selectionQuery.data, selectionFailed]);

  function toggle(id) {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  async function handleUpload(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const { attachment } = await api.attachments.upload(ticketId, file, 'OTHER');
      await queryClient.invalidateQueries({ queryKey: queryKeys.ticketAttachments(ticketId) });
      setChecked((prev) => new Set(prev).add(attachment.id));
    } catch (err) {
      setError(err.message || 'อัปโหลดไม่สำเร็จ');
    } finally {
      setUploading(false);
    }
  }

  // A wrong file comes out here too (feedback #91). The server decides who may, and refuses evidence files.
  async function handleRemove(id) {
    setDeleting(true);
    setError(null);
    try {
      await api.attachments.delete(id);
      await queryClient.invalidateQueries({ queryKey: queryKeys.ticketAttachments(ticketId) });
      setChecked((prev) => new Set([...prev].filter((x) => x !== id)));
    } catch (err) {
      setError(err.message || 'ลบไฟล์ไม่สำเร็จ');
    } finally {
      setDeleting(false);
      setRemoving(null);
    }
  }

  async function handleDownload() {
    setBusy(true);
    setError(null);
    try {
      const selection = { quotation, attachmentIds: files.filter((f) => checked.has(f.id)).map((f) => f.id) };
      if (canSave) {
        await (remaining ? api.storedRemainingInvoices.saveBundleSelection(documentId, selection)
          : api.depositNotices.saveBundleSelection(documentId, selection));
      }
      await onDownload();
      onClose();
    } catch (err) {
      setError(err?.message || 'ดาวน์โหลดไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  }

  // Only the Excel of the document itself: no bundle, nothing saved (board Q09).
  async function handleExcel() {
    setBusyExcel(true);
    setError(null);
    try {
      await onDownloadExcel();
      onClose();
    } catch (err) {
      setError(err?.message || 'ดาวน์โหลดไม่สำเร็จ');
    } finally {
      setBusyExcel(false);
    }
  }

  // The document itself, the quotation if ticked, and the ticked files.
  const fileCount = 1 + (quotation ? 1 : 0) + files.filter((f) => checked.has(f.id)).length;
  const docLabel = `${remaining ? 'ใบแจ้งหนี้ส่วนที่เหลือ' : 'ใบแจ้งมัดจำ'}${docNumber ? ` ${docNumber}` : ''}`;
  const rowClass = 'flex min-h-[52px] min-w-0 cursor-pointer items-center gap-3 border-0 border-t border-solid border-border-subtle px-3 py-2.5 first:border-t-0';
  const boxClass = 'size-6 shrink-0 accent-info-dot';

  return (
    <Modal
      title="ดาวน์โหลด PDF"
      closeLabel="ปิด"
      onClose={onClose}
      testId="document-download-sheet"
      footer={(
        <div className="flex w-full flex-col gap-2">
          <Button onClick={handleDownload} disabled={!ready || busy || busyExcel || uploading || deleting} data-testid="document-download-confirm" className="w-full">
            <Icon name="download" size={16} />
            {busy ? 'กำลังดาวน์โหลด…' : `ดาวน์โหลด PDF · รวม ${fileCount} ไฟล์`}
          </Button>
          {onDownloadExcel ? (
            <Button variant="secondary" onClick={handleExcel} disabled={busy || busyExcel || uploading || deleting} data-testid="document-download-excel" className="w-full">
              {busyExcel ? 'กำลังดาวน์โหลด…' : 'ดาวน์โหลด Excel เฉพาะตัวเอกสาร'}
            </Button>
          ) : null}
        </div>
      )}
    >
      <div className="grid gap-3">
        <p className="m-0 text-sm text-text-muted">
          <b className="text-text">{docLabel}</b> · เลือกไฟล์ที่จะรวมในเอกสาร ระบบจำตัวเลือกครั้งล่าสุดไว้ให้
        </p>
        {!canSave ? (
          <p className="m-0 text-sm text-text-muted" data-testid="sheet-read-only-note">
            ดาวน์โหลดตามไฟล์ที่เลือกไว้ก่อนหน้า (เปลี่ยนได้เฉพาะผู้ที่แก้ไขเอกสารนี้ได้)
          </p>
        ) : null}
        {selectionFailed ? (
          <p role="alert" className="m-0 text-sm text-warning-dark">
            โหลดตัวเลือกที่จำไว้ไม่สำเร็จ ใช้ค่าเริ่มต้น (ใบเสนอราคาและ PO)
          </p>
        ) : null}
        {attachmentsQuery.isError ? (
          <p role="alert" className="m-0 text-sm text-danger">โหลดรายการไฟล์แนบไม่สำเร็จ</p>
        ) : null}
        <div className="overflow-hidden rounded-md border border-border-subtle">
          <label className={`${rowClass} cursor-default`}>
            <input type="checkbox" checked disabled readOnly className={boxClass} />
            <span className="flex min-w-0 flex-col text-sm font-semibold text-text [overflow-wrap:anywhere]">ตัวเอกสาร<small className="text-xs font-normal text-text-muted">รวมเสมอ</small></span>
          </label>
          <label className={rowClass}>
            <input type="checkbox" checked={quotation} disabled={!ready || !canSave} className={boxClass}
              onChange={(e) => setQuotation(e.target.checked)} data-testid="include-quotation" />
            <span className="flex min-w-0 flex-col text-sm font-semibold text-text [overflow-wrap:anywhere]">
              {`ใบเสนอราคาที่อ้างอิง${reference ? ` (${reference})` : ''}`}
              <small className="text-xs font-normal text-text-muted">ใบเสนอราคา</small>
            </span>
          </label>
          {files.map((file) => (
            <div key={file.id} className="flex items-center border-0 border-t border-solid border-border-subtle">
            <label className={`${rowClass} flex-1 border-t-0`}>
              <input type="checkbox" checked={checked.has(file.id)} disabled={!ready || !canSave} className={boxClass}
                onChange={() => toggle(file.id)} data-testid={`include-attachment-${file.id}`} />
              <span className="flex min-w-0 flex-col text-sm font-semibold text-text [overflow-wrap:anywhere]">
                {file.fileName}
                <small className="text-xs font-normal text-text-muted">{file.attachType === 'PO' ? 'PO' : 'ไฟล์แนบ'}</small>
              </span>
            </label>
            {canSave ? (
              <Button type="button" variant="danger" className="mr-2 min-h-[44px] shrink-0" disabled={uploading || deleting || busy}
                aria-label={`${removing === file.id ? 'ยืนยันลบ' : 'ลบ'} ${file.fileName}`}
                onClick={() => (removing === file.id ? handleRemove(file.id) : setRemoving(file.id))}>
                {removing === file.id ? 'ยืนยันลบ' : 'ลบ'}
              </Button>
            ) : null}
            </div>
          ))}
        </div>
        {canSave ? (
          <label className="flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed border-border-input px-3 text-sm font-bold text-text-secondary">
            <Icon name="upload" size={16} />
            <input type="file" accept={UPLOAD_ACCEPT} className="sr-only" onChange={handleUpload}
              disabled={uploading} data-testid="sheet-upload-input" />
            {uploading ? 'กำลังอัปโหลด…' : 'อัปโหลดไฟล์เพิ่ม'}
          </label>
        ) : null}
        {error ? <p role="alert" className="m-0 text-sm text-danger">{error}</p> : null}
      </div>
    </Modal>
  );
}
