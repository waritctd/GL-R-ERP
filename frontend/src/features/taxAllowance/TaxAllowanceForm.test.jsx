import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { api } from '../../api/index.js';
import { TaxAllowanceForm } from './TaxAllowanceForm.jsx';
import {
  emptyAllowanceValues,
} from './taxAllowanceSchema.js';

/** Guards the ล.ย.01 form after it stopped being a five-category wizard and became the government form's own
 * ข้อ 1–15, one collapsible each. What matters now is different: that the page really is the document, that
 * collapsing does not eat data, and that an unsigned declaration cannot be filed. */

function renderForm(props = {}) {
  return render(
    <TaxAllowanceForm
      defaultValues={emptyAllowanceValues()}
      onSubmit={vi.fn()}
      {...props}
    />,
  );
}

describe('TaxAllowanceForm — the signed form gates submission', () => {
  it('the submit button is disabled until the signed scan is attached', () => {
    const { rerender } = renderForm({ signedFormAttached: false });
    expect(screen.getByRole('button', { name: 'ยื่นแบบแจ้ง' }).disabled).toBe(true);

    rerender(
      <TaxAllowanceForm defaultValues={emptyAllowanceValues()} onSubmit={vi.fn()} signedFormAttached />,
    );
    expect(screen.getByRole('button', { name: 'ยื่นแบบแจ้ง' }).disabled).toBe(false);
  });
});

describe('TaxAllowanceForm — read-only', () => {
  it('offers neither a submit control nor the sign-and-file panel', () => {
    renderForm({ readOnly: true, signedFormAttached: true });
    expect(screen.queryByRole('button', { name: 'ยื่นแบบแจ้ง' })).toBeNull();
    expect(screen.queryByRole('button', { name: /ตรวจทาน ลงนาม/ })).toBeNull();
  });
});

describe('TaxAllowanceForm — desktop layout', () => {
  it('keeps every section mounted beside the section list, with filing still gated', () => {
    // The desktop evidence list reads attachments through TanStack Query.
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TaxAllowanceForm defaultValues={emptyAllowanceValues()} onSubmit={vi.fn()} desktop />
      </QueryClientProvider>,
    );
    expect(screen.getByRole('navigation', { name: 'หัวข้อในแบบ' })).not.toBeNull();
    expect(document.getElementById('ta-taxpayer-id')).not.toBeNull();
    expect(document.getElementById('ta-lifeInsuranceAllowance')).not.toBeNull();
    expect(document.getElementById('ta-lorYor01-otherDonationNote')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'ยื่นแบบแจ้ง' }).disabled).toBe(true);
  });

  it('still offers a signed-form upload when the only stored one belongs to the previous filing', async () => {
    vi.spyOn(api.payroll, 'listTaxAllowanceAttachments').mockResolvedValue({
      items: [{ attachmentId: 1, fileName: 'old-signed.pdf', sectionKey: 'signed_form' }],
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TaxAllowanceForm defaultValues={emptyAllowanceValues()} onSubmit={vi.fn()} desktop
          evidenceMode="staging" evidenceDeclarationId={5} onStageEvidence={vi.fn()} />
      </QueryClientProvider>,
    );
    expect(await screen.findByText(/old-signed\.pdf/)).toBeInTheDocument();
    expect(screen.getByLabelText('แนบแบบ ล.ย.01 ที่ลงนามแล้ว')).toBeInTheDocument();
  });
});
