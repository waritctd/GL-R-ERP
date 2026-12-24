/* Tokens only. The ใบรับคืนสินค้า of one งาน (spec 0032 AC-8, board DD13 6), under ใบลดหนี้ on the งาน and on its finance page. Nothing when there
 * are none, or for a reader ส่งของออก is not open to. It changes no money: accounting issues the ใบลดหนี้ itself. */
import { Link, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { canReadOutbound } from '../../app/permissions.js';
import { DeskTag } from '../../components/common/desk.jsx';
import { formatThaiDate } from '../../utils/format.js';
import { joined, qtyText, sumQty } from './paperParts.jsx';

export function JobReturns({ ticketId, user, finance = false }) {
  const { pathname, search } = useLocation();
  const params = { ticketId, size: 50 };
  const query = useQuery({ queryKey: queryKeys.goodsReturns(params), queryFn: () => api.goodsReturns.list(params), enabled: canReadOutbound(user), retry: false });
  const items = query.data?.items ?? [];
  if (!items.length) return null;
  return (
    <section className="grid gap-1 rounded-md border border-solid border-border bg-surface p-5 mobile:p-4" aria-label="ใบรับคืนสินค้า" data-testid="job-returns">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1"><h3 className="m-0 text-lg font-bold">ใบรับคืนสินค้า</h3><small className="text-xs text-text-muted">{finance ? 'ใบนี้ไม่ลดยอดเงิน ออกใบลดหนี้แยก' : 'กดเลขเพื่อเปิดใบ'}</small></div>
      <ul className="m-0 list-none divide-y divide-border-subtle p-0">
        {items.map((r) => (
          <li key={r.id} className="grid gap-0.5 py-2.5 last:pb-0">
            <span className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5"><Link to={`/shipping/returns/${r.id}`} state={{ back: `${pathname}${search}`, backLabel: 'กลับ' }} className="font-bold text-link no-underline hover:underline mobile:inline-flex mobile:min-h-11 mobile:items-center">{r.docNumber}</Link>{r.status === 'CANCELLED' ? <DeskTag tone="bad">ยกเลิก</DeskTag> : null}</span>
              <small className="text-sm text-text-muted">{formatThaiDate(r.returnedOn)}</small>
            </span>
            <small className="text-sm text-text-muted">
              {joined(`${r.source === 'LOAN' ? `จากใบยืม ${r.loanNumber} ·` : r.source === 'PILE' ? 'จากกองคืน' : 'ลูกค้าคืน'} ${qtyText(sumQty([r.qtyGood, r.qtyDamaged]))} แผ่น`, r.qtyDamaged > 0 ? `สภาพดี ${qtyText(r.qtyGood)}` : null, r.qtyDamaged > 0 ? `ชำรุด ${qtyText(r.qtyDamaged)}` : null)}
            </small>
          </li>
        ))}
      </ul>
    </section>
  );
}
