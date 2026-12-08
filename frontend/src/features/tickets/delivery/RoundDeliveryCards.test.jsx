import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RoundDeliveryCards } from './RoundDeliveryCards.jsx';

globalThis.React = React;

const round = (over = {}) => ({
  id: 9, roundNo: 2, status: 'SENT', customerName: 'บริษัท ตัวอย่างค้าปลีก จำกัด', taxId: null, branch: null,
  customerAddress: '99/9 ถ.สุขุมวิท เขตบางนา กรุงเทพฯ 10260', customerPickup: false,
  deliveryAddressSource: 'TYPED', deliveryAddress: '39 ถ.บางนา–ตราด กม.8 บางพลี', deliveryMapUrl: null,
  deliveryContacts: [
    { name: 'คุณวิชัย ตัวอย่าง', role: 'โฟร์แมนหน้างาน', phone: '081-234-5678', contactId: 5 },
    { name: 'คุณนภา ตัวอย่าง', role: 'จัดซื้อ', phone: '02-123-4567 ต่อ 210', contactId: null },
  ],
  ...over,
});

describe('RoundDeliveryCards (feedback #119)', () => {
  afterEach(cleanup);

  it('ออกใบกำกับในนาม: the name and address, and where the tax id lives', () => {
    render(<RoundDeliveryCards round={round()} />);
    const card = screen.getByRole('region', { name: 'ออกใบกำกับในนาม' });
    expect(card.textContent).toContain('บริษัท ตัวอย่างค้าปลีก จำกัด');
    expect(card.textContent).toContain('99/9 ถ.สุขุมวิท เขตบางนา กรุงเทพฯ 10260');
    expect(card.textContent).toContain('เลขผู้เสียภาษีและสาขา อยู่ที่ผู้ออกใบกำกับ');
  });

  it('ส่งของที่: opens a Google Maps search when there is no link, and copies the address', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<RoundDeliveryCards round={round()} />);
    const map = screen.getByRole('link', { name: 'เปิดแผนที่' });
    expect(map.getAttribute('href')).toBe(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('39 ถ.บางนา–ตราด กม.8 บางพลี')}`);
    expect(map.getAttribute('target')).toBe('_blank');
    fireEvent.click(screen.getByRole('button', { name: 'คัดลอก' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('39 ถ.บางนา–ตราด กม.8 บางพลี'));
    expect(await screen.findByText('คัดลอกแล้ว')).toBeTruthy();
  });

  it('ส่งของที่: the round map link wins; a pickup says so; nothing set points to the note', () => {
    render(<RoundDeliveryCards round={round({ deliveryMapUrl: 'https://maps.app.goo.gl/abc' })} />);
    expect(screen.getByRole('link', { name: 'เปิดแผนที่' }).getAttribute('href')).toBe('https://maps.app.goo.gl/abc');
    cleanup();
    render(<RoundDeliveryCards round={round({ customerPickup: true })} />);
    expect(screen.getByRole('region', { name: 'ส่งของที่' }).textContent).toContain('ลูกค้ามารับเอง');
    cleanup();
    render(<RoundDeliveryCards round={round({ deliveryAddress: null, deliveryContacts: [] })} />);
    expect(screen.getByRole('region', { name: 'ส่งของที่' }).textContent).toContain('ยังไม่ระบุที่ส่ง ดูหมายเหตุจากฝ่ายขาย');
    expect(screen.queryByRole('link', { name: 'เปิดแผนที่' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'ติดต่อตอนส่ง' })).toBeNull();
  });

  it('ติดต่อตอนส่ง: each person with a call button', () => {
    render(<RoundDeliveryCards round={round()} />);
    expect(screen.getByRole('region', { name: 'ติดต่อตอนส่ง' }).textContent).toContain('2 คน');
    const call = screen.getByRole('link', { name: 'โทรหาคุณวิชัย ตัวอย่าง 081-234-5678' });
    expect(call.getAttribute('href')).toBe('tel:0812345678');
    expect(screen.getByRole('link', { name: 'โทรหาคุณนภา ตัวอย่าง 02-123-4567 ต่อ 210' }).getAttribute('href')).toBe('tel:021234567');
  });
});
