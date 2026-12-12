import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DeliveryContactsField, DeliveryPlaceField, previousDeliveryOf } from './DeliveryPlaceField.jsx';

globalThis.React = React;

const round = (over = {}) => ({
  id: 9, roundNo: 2, status: 'DRAFT', customerPickup: false, customerAddress: '99/9 ถ.สุขุมวิท เขตบางนา กรุงเทพฯ 10260',
  deliveryAddressSource: null, deliveryAddress: null, deliveryMapUrl: null, deliveryContacts: [],
  deliveryContactChoices: [
    { name: 'คุณวิชัย ตัวอย่าง', role: 'โฟร์แมนหน้างาน', phone: '081-234-5678', contactId: 5 },
    { name: 'คุณนภา ตัวอย่าง', role: 'จัดซื้อ', phone: '02-123-4567', contactId: 6 },
  ],
  ...over,
});
const chip = (name) => screen.getByRole('radio', { name });
const box = () => screen.getByLabelText('ที่อยู่ส่งของ');

describe('ส่งของที่ไหน (feedback #119)', () => {
  afterEach(cleanup);

  it('offers the invoice address, the previous round, pickup and typing; หน้างาน is not offered', () => {
    const previous = { roundNo: 1, deliveryAddress: 'ที่อยู่รอบแรก', deliveryMapUrl: 'https://maps.app.goo.gl/r1' };
    render(<DeliveryPlaceField round={round()} previous={previous} onSave={vi.fn()} />);
    expect(screen.getAllByRole('radio').map((r) => r.textContent)).toEqual(['ที่อยู่ใบกำกับ', 'เหมือนคำขอส่งของ ครั้งที่ 1', 'ลูกค้ามารับเอง', 'พิมพ์เอง']);
    expect(screen.queryByRole('radio', { name: 'หน้างาน' })).toBeNull();
    expect(screen.queryByLabelText('ที่อยู่ส่งของ')).toBeNull(); // nothing picked yet: optional
  });

  it('a chip fills the editable box and saves to this round; editing the box saves only the round', () => {
    const onSave = vi.fn();
    render(<DeliveryPlaceField round={round()} previous={null} onSave={onSave} />);
    expect(screen.queryByRole('radio', { name: /เหมือนคำขอส่งของ/ })).toBeNull();
    fireEvent.click(chip('ที่อยู่ใบกำกับ'));
    expect(onSave).toHaveBeenLastCalledWith({ customerPickup: false, deliveryAddressSource: 'INVOICE_ADDRESS', deliveryAddress: '99/9 ถ.สุขุมวิท เขตบางนา กรุงเทพฯ 10260', deliveryMapUrl: '' });
    expect(box().value).toBe('99/9 ถ.สุขุมวิท เขตบางนา กรุงเทพฯ 10260');
    expect(chip('ที่อยู่ใบกำกับ').getAttribute('aria-checked')).toBe('true');
    fireEvent.change(box(), { target: { value: '99/9 ถ.สุขุมวิท ชั้น 2 ประตูหลัง' } });
    fireEvent.blur(box());
    // an edited box is the rep's own text, no longer labelled as the invoice address
    expect(onSave).toHaveBeenLastCalledWith({ deliveryAddressSource: 'TYPED', deliveryAddress: '99/9 ถ.สุขุมวิท ชั้น 2 ประตูหลัง' });
    expect(chip('พิมพ์เอง').getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText('แก้ที่อยู่ในกล่องนี้ได้ ไม่เปลี่ยนข้อมูลลูกค้า')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('ลิงก์แผนที่ หรือปักหมุด'), { target: { value: 'https://maps.app.goo.gl/x' } });
    fireEvent.blur(screen.getByLabelText('ลิงก์แผนที่ หรือปักหมุด'));
    expect(onSave).toHaveBeenLastCalledWith({ deliveryMapUrl: 'https://maps.app.goo.gl/x' });
  });

  it('เหมือนคำขอส่งของ ครั้งที่ N copies that round, pickup is the existing customerPickup flag, พิมพ์เอง keeps what is typed', () => {
    const onSave = vi.fn();
    const previous = { roundNo: 1, deliveryAddress: 'ที่อยู่รอบแรก', deliveryMapUrl: 'https://maps.app.goo.gl/r1' };
    render(<DeliveryPlaceField round={round()} previous={previous} onSave={onSave} />);
    fireEvent.click(chip('เหมือนคำขอส่งของ ครั้งที่ 1'));
    expect(onSave).toHaveBeenLastCalledWith({ customerPickup: false, deliveryAddressSource: 'PREVIOUS_ROUND', deliveryAddress: 'ที่อยู่รอบแรก', deliveryMapUrl: 'https://maps.app.goo.gl/r1' });
    fireEvent.click(chip('ลูกค้ามารับเอง'));
    expect(onSave).toHaveBeenLastCalledWith({ customerPickup: true });
    expect(screen.queryByLabelText('ที่อยู่ส่งของ')).toBeNull();
    fireEvent.click(chip('พิมพ์เอง'));
    expect(onSave).toHaveBeenLastCalledWith({ customerPickup: false, deliveryAddressSource: 'TYPED', deliveryAddress: 'ที่อยู่รอบแรก', deliveryMapUrl: 'https://maps.app.goo.gl/r1' });
  });

  it('a chip that changes the address drops the old map pin unless it brings its own', () => {
    const onSave = vi.fn();
    render(<DeliveryPlaceField round={round({ deliveryAddressSource: 'TYPED', deliveryAddress: 'หน้างานเดิม', deliveryMapUrl: 'https://maps.app.goo.gl/old' })}
      previous={{ roundNo: 1, deliveryAddress: 'ที่อยู่รอบแรก', deliveryMapUrl: null }} onSave={onSave} />);
    fireEvent.click(chip('ที่อยู่ใบกำกับ'));
    expect(onSave.mock.lastCall[0].deliveryMapUrl).toBe('');
    fireEvent.click(chip('เหมือนคำขอส่งของ ครั้งที่ 1'));
    expect(onSave.mock.lastCall[0].deliveryMapUrl).toBe('');
    expect(screen.getByLabelText('ลิงก์แผนที่ หรือปักหมุด').value).toBe('');
  });

  it('shows what the round already has', () => {
    render(<DeliveryPlaceField round={round({ customerPickup: true, deliveryAddressSource: 'TYPED', deliveryAddress: 'x' })} onSave={vi.fn()} />);
    expect(chip('ลูกค้ามารับเอง').getAttribute('aria-checked')).toBe('true');
  });

  it('previousDeliveryOf: the newest other round that has an address', () => {
    const rounds = [{ id: 9, roundNo: 3, deliveryAddress: 'ตัวเอง' }, { id: 8, roundNo: 2, deliveryAddress: null }, { id: 7, roundNo: 1, deliveryAddress: 'รอบแรก' }];
    expect(previousDeliveryOf(rounds, 9)?.roundNo).toBe(1);
    expect(previousDeliveryOf([], 9)).toBeNull();
  });
});

describe('ติดต่อใครตอนส่ง (feedback #119)', () => {
  afterEach(cleanup);

  it('ticks the job contacts on and off, several at once', () => {
    const onSave = vi.fn();
    const { rerender } = render(<DeliveryContactsField round={round()} onSave={onSave} />);
    fireEvent.click(screen.getByRole('checkbox', { name: /คุณวิชัย ตัวอย่าง/ }));
    expect(onSave).toHaveBeenLastCalledWith({ deliveryContacts: [{ name: 'คุณวิชัย ตัวอย่าง', role: 'โฟร์แมนหน้างาน', phone: '081-234-5678', contactId: 5 }] });
    rerender(<DeliveryContactsField round={round({ deliveryContacts: [{ name: 'คุณวิชัย ตัวอย่าง', role: 'โฟร์แมนหน้างาน', phone: '081-234-5678', contactId: 5 }] })} onSave={onSave} />);
    expect(screen.getByRole('checkbox', { name: /คุณวิชัย ตัวอย่าง/ }).checked).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: /คุณนภา ตัวอย่าง/ }));
    expect(onSave.mock.lastCall[0].deliveryContacts.map((c) => c.contactId)).toEqual([5, 6]);
    fireEvent.click(screen.getByRole('checkbox', { name: /คุณวิชัย ตัวอย่าง/ }));
    expect(onSave).toHaveBeenLastCalledWith({ deliveryContacts: [] });
  });

  it('adds another person with name, role and phone, kept on this round only, and removes them', () => {
    const onSave = vi.fn();
    const typed = { name: 'คุณอรุณ', role: 'รปภ.', phone: '089-765-4321', contactId: null };
    const { rerender } = render(<DeliveryContactsField round={round()} onSave={onSave} />);
    fireEvent.click(screen.getByRole('button', { name: 'เพิ่มชื่อและเบอร์ของคนอื่น' }));
    expect(screen.getByRole('button', { name: 'เพิ่ม' }).disabled).toBe(true); // a name is needed
    fireEvent.change(screen.getByLabelText('ชื่อ'), { target: { value: ' คุณอรุณ ' } });
    fireEvent.change(screen.getByLabelText('หน้าที่'), { target: { value: 'รปภ.' } });
    fireEvent.change(screen.getByLabelText('เบอร์โทร'), { target: { value: '089-765-4321' } });
    fireEvent.click(screen.getByRole('button', { name: 'เพิ่ม' }));
    expect(onSave).toHaveBeenLastCalledWith({ deliveryContacts: [typed] });
    // a picked person no longer in the job's list stays visible and removable; same name and phone typed twice are two rows
    const gone = { name: 'คุณเก่า', role: null, phone: '02-000-0000', contactId: 99 };
    const twin = { ...typed, role: 'คนขับ' };
    rerender(<DeliveryContactsField round={round({ deliveryContacts: [gone, typed, twin] })} onSave={onSave} />);
    expect(screen.getAllByRole('button', { name: 'เอา คุณอรุณ ออก' })).toHaveLength(2);
    fireEvent.click(screen.getAllByRole('button', { name: 'เอา คุณอรุณ ออก' })[0]);
    expect(onSave).toHaveBeenLastCalledWith({ deliveryContacts: [gone, twin] });
    fireEvent.click(screen.getByRole('button', { name: 'เอา คุณเก่า ออก' }));
    expect(onSave).toHaveBeenLastCalledWith({ deliveryContacts: [typed, twin] });
  });
});
