import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { LOR_YOR_01_SECTIONS } from './taxAllowanceSchema.js';

/** Desktop rail: every ข้อ's evidence in one list. Read-only; adding, removing and downloading stay with each
 * ข้อ's own TaxAllowanceEvidencePanel, whose query this shares. */
export function TaxAllowanceEvidenceSummary({ declarationId, staged = {} }) {
  const query = useQuery({
    queryKey: queryKeys.taxAllowanceAttachments(declarationId),
    queryFn: () => api.payroll.listTaxAllowanceAttachments(declarationId).then((response) => response.items || []),
    enabled: declarationId != null,
  });
  const files = LOR_YOR_01_SECTIONS.flatMap((section) => [
    ...(staged?.[section.key] ?? []).map((item) => ({ id: item.tempId, name: item.fileName, no: section.no, pending: true })),
    ...(query.data ?? [])
      .filter((item) => !item.deletedAt && item.sectionKey === section.key)
      .map((item) => ({ id: item.attachmentId, name: item.fileName, no: section.no })),
  ]);

  return (
    <section className="grid gap-2 rounded-md border border-border bg-surface p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="m-0 text-base">หลักฐานแสดงสิทธิ (สำเนา)</h2>
        <span className="shrink-0 text-xs text-text-muted">{files.length} ไฟล์</span>
      </div>
      {files.length === 0 ? <p className="m-0 text-xs text-text-muted">ยังไม่มีไฟล์แนบ</p> : (
        <ul className="m-0 grid list-none gap-2 p-0">
          {files.map((file) => (
            <li key={file.id} className="grid gap-0.5 text-sm">
              <span className="truncate font-bold text-text">{file.name}</span>
              <span className="text-xs text-text-muted">ข้อ {file.no}{file.pending ? ' · รอส่ง' : ''}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
