import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { PageStack } from '../../components/common/Layout.jsx';
import { formatMoney } from '../../utils/format.js';
import { MissingSlips, SlipFields, SlipRow, unresolvedReturns, useSlips } from './PaymentSlips.jsx';

const CARD = 'grid gap-3 rounded-md border border-border bg-surface p-5 mobile:p-4';

/** /payment-slips: any sales user sends a slip for any open job, and sees what account sent back. */
export function PaymentSlipsPage({ user }) {
  const [q, setQ] = useState('');
  const [deal, setDeal] = useState(null);
  const deals = useQuery({
    queryKey: queryKeys.paymentSlipsOpenDeals(q.trim()),
    queryFn: () => api.paymentSlips.openDeals(q.trim()).then((r) => r.deals ?? []),
  });
  const slips = useSlips({});
  const mine = slips.data ?? [];
  const returned = unresolvedReturns(mine);
  const others = mine.filter((s) => !returned.includes(s));
  const resend = (s) => setDeal({ ticketId: s.ticketId, code: s.ticketCode, customerName: s.customerName, amountDue: s.amount });
  return (
    <PageStack className="max-w-[720px]">
      <PageHeader title="สลิปรับเงิน" subtitle="แนบสลิปแล้วบัญชีจะยืนยันรับเงินจากสลิปนี้" />
      {returned.length ? (
        <section aria-labelledby="slip-returned" className={CARD}>
          <h2 id="slip-returned" className="m-0 text-lg font-extrabold">บัญชีส่งกลับ</h2>
          <ul className="m-0 grid list-none divide-y divide-border p-0">
            {returned.map((s) => (
              <li key={s.id} className="grid gap-1 pb-3">
                <ul className="m-0 list-none p-0"><SlipRow slip={s} user={user} showDeal /></ul>
                <Button type="button" className="min-h-11" onClick={() => resend(s)}>ส่งใหม่</Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <section aria-labelledby="slip-find" className={CARD}>
        <h2 id="slip-find" className="m-0 text-lg font-extrabold">ขอยืนยันรับเงิน</h2>
        <input type="search" aria-label="ค้นหางาน" placeholder="ค้นหาเลขงาน ลูกค้า หรือโครงการ" value={q} onChange={(e) => setQ(e.target.value)} />
        {deals.error ? <p role="alert" className="m-0 text-sm font-bold text-danger">{deals.error.message}</p> : null}
        {deals.data?.length === 0 ? <p className="m-0 text-sm text-text-muted">ไม่พบงานที่รอรับเงิน</p> : null}
        <ul className="m-0 grid list-none divide-y divide-border p-0">
          {(deals.data ?? []).map((d) => (
            <li key={d.ticketId} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <span className="grid min-w-0 flex-1 gap-0.5">
                <strong className="[overflow-wrap:anywhere]">{`${d.code} · ${d.customerName ?? ''}`}</strong>
                <span className="text-sm text-text-muted">{[d.projectName, d.amountDue != null ? `ค้างรับ ${formatMoney(d.amountDue)}` : null].filter(Boolean).join(' · ')}</span>
              </span>
              <Button type="button" variant="secondary" className="min-h-11" onClick={() => setDeal(d)}>แนบสลิป</Button>
            </li>
          ))}
        </ul>
      </section>
      {others.length ? (
        <section aria-labelledby="slip-sent" className={CARD}>
          <h2 id="slip-sent" className="m-0 text-lg font-extrabold">สลิปที่ส่งแล้ว</h2>
          <ul className="m-0 grid list-none divide-y divide-border p-0">
            {others.map((s) => <SlipRow key={s.id} slip={s} user={user} showDeal />)}
          </ul>
        </section>
      ) : null}
      <MissingSlips user={user} />
      {deal ? (
        <Modal title={`ส่งสลิป ${deal.code}`} subtitle={deal.customerName} onClose={() => setDeal(null)}>
          <SlipFields ticketId={deal.ticketId} amountDue={deal.amountDue} onSent={() => setDeal(null)} />
        </Modal>
      ) : null}
    </PageStack>
  );
}
