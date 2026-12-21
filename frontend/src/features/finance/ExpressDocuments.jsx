import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { downloadBlob, extensionForBlob, fetchDocumentBlob } from '../../utils/download.js';
import { zipBlob } from '../../utils/zip.js';
import { useSlips } from '../paymentSlips/PaymentSlips.jsx';
import { DownloadButton } from './FinanceMilestoneSections.jsx';

const base = (name = '') => name.replace(/\.[^.]*$/, '');
const ext = (name = '') => (name.includes('.') ? name.split('.').pop().toLowerCase() : 'pdf');

const fromFile = (label) => (f) => ({
  key: `file-${f.id}`, label, name: f.fileName, path: f.downloadPath ?? api.attachments.fileUrl(f.id), filename: base(f.fileName), format: ext(f.fileName),
});
const fromDoc = (label) => (d) => ({ key: `${label}-${d.id}`, label, name: d.docNumber ?? d.number, path: d.downloadPath, filename: d.docNumber ?? d.number });

/** The sales manager's "ชุดเอกสารสำหรับ Express": everything account files in Express for this deal, in one list. */
export function ExpressDocuments({ deal, onError }) {
  const slips = useSlips({ ticketId: deal.id });
  const files = useQuery({
    queryKey: queryKeys.ticketAttachments(deal.id),
    queryFn: () => api.attachments.list(deal.id).then((r) => r.attachments ?? []),
    retry: false,
  });
  const d = deal.documents;
  const issued = (docs) => docs.filter((x) => x.status === 'ISSUED');
  const rows = [
    ...(slips.data ?? []).filter((s) => ['PENDING', 'CONFIRMED'].includes(s.status)).map((s) => ({
      key: `slip-${s.id}`, label: 'สลิป', name: s.fileName, path: api.paymentSlips.fileUrl(s.id), filename: base(s.fileName), format: ext(s.fileName),
    })),
    ...(d.acceptedQuotation?.downloadPath ? [fromDoc('ใบเสนอราคา')(d.acceptedQuotation)] : []),
    ...(d.purchaseOrders ?? []).map(fromFile('ใบสั่งซื้อ')),
    ...issued(d.depositNotices).map(fromDoc('ใบแจ้งมัดจำ')),
    ...issued(d.remainingInvoices).map(fromDoc('ใบแจ้งหนี้ส่วนที่เหลือ')),
    ...(d.taxInvoices ?? []).map(fromFile('ใบกำกับภาษี')),
    ...(files.data ?? []).filter((f) => f.attachType === 'DELIVERY_PROOF').map(fromFile('หลักฐานการส่งมอบ')),
  ];
  const failed = slips.isError || files.isError;
  const loading = slips.isLoading || files.isLoading;
  const [zipping, setZipping] = useState(false);
  // Every file comes through its own endpoint, so each keeps its own access check. One refusal fails the whole set:
  // a zip with a document silently missing would be filed in Express as complete.
  async function downloadAll() {
    setZipping(true);
    onError?.('');
    try {
      const entries = [];
      for (const r of rows) {
        const blob = await fetchDocumentBlob(r.path);
        entries.push({ name: `${r.label} ${r.filename}`, ext: extensionForBlob(blob, r.format ?? 'pdf'), blob });
      }
      downloadBlob(await zipBlob(entries), `เอกสาร ${deal.code ?? deal.id}`, 'zip');
    } catch (err) {
      onError?.(err.message || 'ดาวน์โหลดไม่สำเร็จ');
    } finally {
      setZipping(false);
    }
  }
  return (
    <section aria-labelledby="express-title" className="grid min-w-0 gap-2 rounded-md border border-border bg-surface p-4" data-testid="express-documents">
      <h2 id="express-title" className="m-0 text-lg font-extrabold text-text">เอกสารสำหรับ Express</h2>
      {failed ? <p role="alert" className="m-0 text-sm text-danger">โหลดเอกสารบางส่วนไม่สำเร็จ รายการนี้อาจไม่ครบ</p> : null}
      {rows.length > 1 && !loading && !failed ? (
        <Button type="button" className="min-h-11 justify-self-stretch sm:justify-self-start" loading={zipping} onClick={downloadAll}>
          <Icon name="download" size={16} />ดาวน์โหลดทั้งหมด ({rows.length})
        </Button>
      ) : null}
      {slips.isLoading || files.isLoading ? <p role="status" className="m-0 text-sm text-text-muted">กำลังโหลด…</p> : null}
      {rows.length ? (
        <ul className="m-0 grid list-none divide-y divide-border p-0">
          {rows.map((r) => (
            <li key={r.key} className="flex items-center gap-3 py-2">
              <span className="grid min-w-0 flex-1">
                <b className="text-sm text-text">{r.label}</b>
                <span className="text-sm text-text-muted [overflow-wrap:anywhere]">{r.name}</span>
              </span>
              <span className="w-24 flex-none">
                <DownloadButton path={r.path} name={`${r.label} ${r.name}`} filenameBase={r.filename} format={r.format} onError={onError} />
              </span>
            </li>
          ))}
        </ul>
      ) : slips.isLoading || files.isLoading ? null : <p className="m-0 text-sm text-text-muted">ยังไม่มีเอกสาร</p>}
    </section>
  );
}
