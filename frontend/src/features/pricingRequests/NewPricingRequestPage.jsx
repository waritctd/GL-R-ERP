import { useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../api/index.js';
import { Panel } from '../../components/common/Layout.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { PhoneHeader } from '../../components/layout/PhoneShell.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { JobChoice, forAddOn, useJobChoice } from './PricingRequestJobPicker.jsx';
import { PricingRequestCreateModal } from './PricingRequestCreateModal.jsx';

/**
 * /pricing-requests/new: a blank คำขอราคา, like /quotations/new. The งาน section says which job it belongs to (none yet,
 * an existing one, a new one); the job is woken, created or opened only when the user saves.
 */
export function NewPricingRequestPage({ user, showToast }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const phone = useIsMobile();
  const choice = useJobChoice(user);
  const createdIdRef = useRef(null);
  const addOnRef = useRef(false);
  const { job, party } = choice;

  // What the form seeds from a picked job: its lines, and the live quotation's lines (the chosen contractor's own).
  const ticketQuery = useQuery({
    queryKey: ['pricingRequests', 'new', 'ticket', job?.id],
    queryFn: () => api.tickets.get(job.id).then((r) => r.ticket),
    enabled: job != null,
  });
  const sourceId = party?.latestQuotationId ?? job?.liveDirectQuotation?.id ?? null;
  const sourceQuery = useQuery({
    queryKey: ['pricingRequests', 'new', 'source', sourceId],
    queryFn: () => api.dealQuotations.get(sourceId).then((r) => r.quotation),
    enabled: sourceId != null && !choice.addOn,
    retry: false,
  });
  const seeding = job != null && (ticketQuery.isLoading || (sourceId != null && !choice.addOn && sourceQuery.isLoading));

  async function createFn(payload) {
    const target = await choice.resolve();
    addOnRef.current = target.addOn != null;
    let created;
    if (target.ticketId == null) created = await api.pricingRequests.createWithoutJob(payload);
    else if (target.addOn === 'new') created = await api.pricingRequests.createInAddOn(target.ticketId, forAddOn(payload));
    else if (target.addOn === 'existing') created = await api.pricingRequests.create(target.ticketId, forAddOn(payload));
    else created = await api.pricingRequests.create(target.ticketId, payload);
    createdIdRef.current = created?.pricingRequest?.summary?.id ?? null;
    return created;
  }

  function done() {
    queryClient.invalidateQueries({ queryKey: ['pricingRequests'] });
    queryClient.invalidateQueries({ queryKey: ['tickets'] });
    showToast?.('success', 'บันทึกคำขอราคาแล้ว');
    navigate(createdIdRef.current != null ? `/pricing-requests/${createdIdRef.current}` : '/pricing-requests', { replace: true });
  }

  const customer = choice.mode === 'create' ? choice.dealForm.customer : null;
  const formDeal = choice.mode === 'pick' ? job : customer ? { customerId: customer.id, customerName: customer.name } : null;
  // A fresh form per picked job / contractor: the lines seed once, at mount.
  const formKey = `${choice.mode}-${job?.id ?? ''}-${party?.id ?? ''}-${seeding ? 'wait' : 'ready'}`;

  return (
    <div className="grid w-full min-w-0 max-w-page grid-cols-1 gap-[18px]">
      {phone ? <PhoneHeader title="สร้างคำขอราคา" back={{ to: '/pricing-requests', label: 'คิวขอราคา' }} /> : null}
      <PageHeader
        className="mobile:hidden"
        title="สร้างคำขอราคา"
        subtitle="ส่งรายการสินค้าให้ฝ่ายนำเข้าทำราคา"
        actions={<Link to="/pricing-requests" className="text-sm">กลับคิวขอราคา</Link>}
      />
      {(
        <PricingRequestCreateModal
          key={formKey}
          page
          jobSection={<Panel title="งาน"><JobChoice choice={choice} showToast={showToast} /></Panel>}
          jobSummary={choice.summary}
          party={party}
          sourceQuotation={choice.addOn ? null : sourceQuery.data ?? null}
          ticketItems={ticketQuery.data?.items ?? []}
          deal={formDeal}
          showToast={showToast}
          initialRecipientType={sourceQuery.data?.recipientType ?? job?.liveDirectQuotation?.recipientType ?? null}
          onClose={() => navigate('/pricing-requests')}
          onCreated={done}
          createFn={createFn}
          submitFn={(id) => api.pricingRequests.submit(id)}
          updateFn={(id, payload) => api.pricingRequests.update(id, addOnRef.current ? forAddOn(payload) : payload)}
        />
      )}
    </div>
  );
}

export default NewPricingRequestPage;
