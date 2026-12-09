import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { DealContactsCard, DealDocumentsCard } from './DealOverviewCards.jsx';

describe('DealOverviewCards', () => {
  it('contacts: position (else role) under the name, phone is a tel: link; no contacts draws nothing', () => {
    const parties = [
      { id: 1, role: 'BUYER', contactName: 'คุณตัวอย่าง', contactPhone: '081-000-0000', contactPosition: null },
      { id: 2, role: 'OWNER', contactName: null, contactPhone: '082-000-0000' },
    ];
    const { container, rerender } = render(<DealContactsCard parties={parties} isPhone={false} />);
    expect(screen.getByText('ผู้รับเหมา')).toBeTruthy();
    expect(screen.getByRole('link', { name: '081-000-0000' }).getAttribute('href')).toBe('tel:0810000000');
    expect(screen.queryByText('082-000-0000')).toBeNull();
    rerender(<DealContactsCard parties={[]} isPhone={false} />);
    expect(container.textContent).toBe('');
  });

  it('documents: desktop rows open by button, no rows draws nothing', () => {
    const { container, rerender } = render(
      <MemoryRouter><DealDocumentsCard isPhone={false} rows={[{ key: 'q', title: 'ใบเสนอราคา QT-1', sub: '฿1.00', to: '/quotations/1' }]} /></MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: /เปิดดู/ }).getAttribute('href')).toBe('/quotations/1');
    rerender(<MemoryRouter><DealDocumentsCard isPhone={false} rows={[]} /></MemoryRouter>);
    expect(container.textContent).toBe('');
  });
});
