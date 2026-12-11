/** M67: one draft ใบขอซื้อ on its own page, reached from the deal's ส่งของ tab. The body and every action are
 * ImportRequestFactoryCard's own (`page`); who may write mirrors DealFulfilmentPanel. */
import { useQuery } from '@tanstack/react-query';
import { Link, Navigate, useParams } from 'react-router-dom';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { PhoneHeader } from '../../components/layout/PhoneShell.jsx';
import { isSalesOwner } from './dealOwnership.js';
import { ImportRequestFactoryCard } from './ImportRequestFactoryCard.jsx';
import { runsImportSteps } from '../../app/permissions.js';

export function IrDraftPage({ user, showToast }) {
  const { ticketId, irId } = useParams();
  const isPhone = useIsMobile();
  const back = `/tickets/${ticketId}?tab=ship`;
  const ticket = useQuery({ queryKey: queryKeys.ticketDetail(ticketId), queryFn: () => api.tickets.get(ticketId).then((r) => r.ticket) });
  const irs = useQuery({ queryKey: queryKeys.storedImportRequests(ticketId), queryFn: () => api.storedImportRequests.listForTicket(ticketId).then((r) => r.importRequests ?? []) });
  if (ticket.isError || irs.isError) return <p role="alert" className="m-0 text-sm text-danger">โหลดใบขอซื้อไม่สำเร็จ</p>;
  if (!ticket.data || !irs.data) return <p className="m-0 text-sm text-text-muted">กำลังโหลดใบขอซื้อ…</p>;
  const row = irs.data.find((r) => String(r.id) === irId);
  // Issued or deleted: the deal's tab is where it lives now.
  if (row?.status !== 'DRAFT') return <Navigate to={back} replace />;
  const summary = ticket.data.summary;
  const owner = isSalesOwner(summary, user);
  return (
    <div className="mx-auto w-full max-w-2xl">
      <PhoneHeader title="ใบขอซื้อรายโรงงาน" back={{ to: back, label: 'งาน' }} />
      {isPhone ? null : (
        <header className="mb-4 grid justify-items-start gap-1">
          <Link to={back} className="text-sm font-bold text-link no-underline">‹ กลับสู่งาน</Link>
          <h1 className="m-0 text-2xl">ใบขอซื้อรายโรงงาน</h1>
        </header>
      )}
      <ImportRequestFactoryCard
        page
        row={row}
        ticketId={ticketId}
        showToast={showToast}
        canFullWrite={user.role === 'ceo' || owner}
        canFooterWrite={user.role === 'ceo'}
        canSetLeadTime={runsImportSteps(user)}
        canEmailWrite={user.role === 'ceo' || owner}
        dealLabel={[summary?.customerName, summary?.code].filter(Boolean).join(' · ')}
      />
    </div>
  );
}
