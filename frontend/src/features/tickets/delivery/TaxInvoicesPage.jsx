import { PageHeader } from '../../../components/common/PageHeader.jsx';
import { useIsMobile } from '../../../hooks/useIsMobile.js';
import { InvoiceQueue } from './InvoiceQueue.jsx';

/** /tax-invoices. Grant holders act on the queue; account without the grant reads it (DeliveryRequestService#invoiceQueue). */
export function TaxInvoicesPage({ user }) {
  const phone = useIsMobile();
  return (
    <>
      {phone ? null : <PageHeader title="ใบกำกับภาษี" />}
      <InvoiceQueue readOnly={!user.canIssueTaxInvoice} />
    </>
  );
}
