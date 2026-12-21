import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { DeskPanel, DeskTag, deskBody } from '../../components/common/desk.jsx';
import { cn } from '../../utils/cn.js';
import { ACCEPT, bytesToLabel, prepareFile } from './TaxAllowanceEvidencePanel.jsx';
import { LOR_YOR_01_SECTIONS, SIGNED_FORM_EVIDENCE_KEY } from './taxAllowanceSchema.js';
import { SHORT_TITLES } from './taxAllowanceDeskLabels.js';

// Desktop evidence: every ข้อ's files in one list with one drop zone. Same three modes, API calls and
// per-ข้อ `sectionKey` tagging as the phone's TaxAllowanceEvidencePanel.

const EVIDENCE_SECTIONS = LOR_YOR_01_SECTIONS.filter((section) => section.fields.length > 0);
const LINK = 'cursor-pointer border-0 bg-transparent p-0 text-xs font-bold text-link';

/** Attach / remove / download, shared by the list below and the signed-form step. */
export function useEvidenceFiles({ mode, declarationId, staged = {}, onStage, onUnstage, showToast }) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: queryKeys.taxAllowanceAttachments(declarationId),
    queryFn: () => api.payroll.listTaxAllowanceAttachments(declarationId).then((response) => response.items || []),
    enabled: declarationId != null,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.taxAllowanceAttachments(declarationId) });
  const upload = useMutation({
    mutationFn: ({ file, sectionKey }) => api.payroll.uploadTaxAllowanceAttachment(declarationId, file, sectionKey),
    onSuccess: () => { refresh(); showToast?.('success', 'แนบหลักฐานเรียบร้อย'); },
    onError: (error) => showToast?.('error', error.message || 'แนบหลักฐานไม่สำเร็จ'),
  });
  const remove = useMutation({
    mutationFn: (attachmentId) => api.payroll.deleteTaxAllowanceAttachment(attachmentId),
    onSuccess: () => { refresh(); showToast?.('success', 'ลบไฟล์แนบแล้ว'); },
    onError: (error) => showToast?.('error', error.message || 'ลบไฟล์แนบไม่สำเร็จ'),
  });

  async function attach(sectionKey, file) {
    if (!file) return;
    try {
      const prepared = await prepareFile(file);
      if (mode === 'direct') upload.mutate({ file: prepared, sectionKey });
      else if (mode === 'staging') onStage?.(sectionKey, prepared);
    } catch (error) {
      showToast?.('error', error.message || 'เตรียมไฟล์แนบไม่สำเร็จ');
    }
  }

  async function download(attachment) {
    try {
      const blob = await api.payroll.downloadTaxAllowanceAttachment(attachment.attachmentId);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = attachment.fileName || `evidence-${attachment.attachmentId}`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      showToast?.('error', error.message || 'ดาวน์โหลดไฟล์ไม่สำเร็จ');
    }
  }

  const stored = (query.data ?? []).filter((item) => !item.deletedAt);
  const rowsFor = (sectionKey) => [
    ...(staged?.[sectionKey] ?? []).map((item) => ({
      id: item.tempId, name: item.fileName, size: item.fileSize, sectionKey, pending: true,
      onRemove: () => onUnstage?.(sectionKey, item.tempId),
    })),
    ...stored.filter((item) => (item.sectionKey ?? null) === sectionKey).map((item) => ({
      id: item.attachmentId, name: item.fileName, size: item.fileSize, sectionKey,
      onDownload: () => download(item),
      onRemove: mode === 'direct' ? () => remove.mutate(item.attachmentId) : undefined,
    })),
  ];
  const files = [...EVIDENCE_SECTIONS.map((section) => section.key), null].flatMap(rowsFor);

  return {
    files,
    signed: rowsFor(SIGNED_FORM_EVIDENCE_KEY),
    attach,
    canAttach: (mode === 'staging' && Boolean(onStage)) || mode === 'direct',
    uploading: upload.isPending,
    loading: query.isLoading,
    error: query.isError,
  };
}

export function TaxAllowanceEvidenceSummary({ evidence, activeSectionKey }) {
  const [chosen, setChosen] = useState(null);
  // Follows the section list until the employee picks a ข้อ by hand.
  const active = EVIDENCE_SECTIONS.some((section) => section.key === activeSectionKey) ? activeSectionKey : null;
  const target = chosen ?? active ?? EVIDENCE_SECTIONS[0].key;
  const noOf = (key) => EVIDENCE_SECTIONS.find((section) => section.key === key)?.no;
  const { files } = evidence;

  return (
    <DeskPanel title="หลักฐานแสดงสิทธิ (สำเนา)" meta={`${files.length} ไฟล์`}>
      <div className={deskBody}>
        {evidence.loading ? <p className="m-0 text-xs text-text-muted">กำลังโหลดไฟล์แนบ…</p> : null}
        {evidence.error ? <p className="m-0 text-xs text-danger">โหลดไฟล์แนบไม่สำเร็จ</p> : null}
        {files.length === 0 ? (
          evidence.loading || evidence.error ? null : <p className="m-0 text-xs text-text-muted">ยังไม่มีไฟล์แนบ</p>
        ) : (
          <ul className="-mx-5 my-0 grid list-none grid-cols-[minmax(0,1fr)] p-0">
            {files.map((file) => (
              <li key={file.id} className="grid grid-cols-[minmax(0,1fr)] gap-1.5 border-0 border-t border-solid border-border-subtle px-5 py-3 first:border-t-0 first:pt-0">
                <span className="flex items-baseline justify-between gap-3">
                  {file.onDownload ? (
                    <button type="button" onClick={file.onDownload}
                      className="min-w-0 cursor-pointer truncate border-0 bg-transparent p-0 text-left text-md font-bold text-link">
                      {file.name}
                    </button>
                  ) : <b className="min-w-0 truncate text-md">{file.name}</b>}
                  {file.pending ? <DeskTag>รอส่ง</DeskTag> : null}
                </span>
                <span className="flex items-baseline justify-between gap-3 text-xs text-text-muted">
                  <span>
                    {[bytesToLabel(file.size), file.sectionKey ? `ข้อ ${noOf(file.sectionKey)}` : 'ไม่ได้ระบุหมวด']
                      .filter(Boolean).join(' · ')}
                  </span>
                  {file.onRemove ? (
                    <button type="button" onClick={file.onRemove} aria-label={`ลบไฟล์ ${file.name}`}
                      className={cn(LINK, 'text-danger')}>ลบ</button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        )}
        {evidence.canAttach ? (
          <>
            <label className="flex items-center justify-between gap-2 text-xs text-text-muted">
              <span className="shrink-0">แนบเป็นหลักฐานของ</span>
              <select value={target} onChange={(event) => setChosen(event.target.value)}
                className="h-8 min-h-8 min-w-0 flex-1 text-xs">
                {EVIDENCE_SECTIONS.map((section) => (
                  <option key={section.key} value={section.key}>ข้อ {section.no} · {SHORT_TITLES[section.key]}</option>
                ))}
              </select>
            </label>
            <label
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => { event.preventDefault(); evidence.attach(target, event.dataTransfer.files?.[0]); }}
              className="grid min-h-[60px] cursor-pointer place-content-center gap-1 rounded-md border-[1.5px] border-dashed border-border-input bg-surface-subtle p-3 text-center text-sm font-normal leading-[1.45] text-text-muted focus-within:border-primary"
            >
              {evidence.uploading ? <span>กำลังอัปโหลด…</span> : (
                <>
                  <span>ลากไฟล์มาวาง หรือ</span>
                  <b className="text-link">เลือกไฟล์</b>
                </>
              )}
              <input type="file" accept={ACCEPT} className="sr-only" disabled={evidence.uploading}
                aria-label="เลือกไฟล์หลักฐาน"
                onChange={(event) => { evidence.attach(target, event.target.files?.[0]); event.target.value = ''; }} />
            </label>
            <span className="text-xs text-text-muted">PDF, JPG หรือ PNG เช่น ทะเบียนสมรส สูติบัตรบุตร ใบเสร็จเบี้ยประกัน</span>
          </>
        ) : null}
      </div>
    </DeskPanel>
  );
}
