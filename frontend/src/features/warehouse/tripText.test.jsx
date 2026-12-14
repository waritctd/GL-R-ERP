import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NAME_MODES, RoundText, setNameMode, stopsText, useNameMode, useNameModeOwner } from './tripText.jsx';
import { scheduleRows } from './TripsSchedule.jsx';

globalThis.React = React;

const round = (over = {}) => ({
  roundId: 1, ticketId: 11, roundNo: 2, displayCode: 'PR-2026-0013-1', customerName: 'บริษัท ตัวอย่างค้าปลีก จำกัด',
  projectName: 'Mega Bangna Retail', remaining: 300, customerPickup: false, deliveryAddress: '39 ถ.บางนา–ตราด บางพลี สมุทรปราการ',
  deliveryMapUrl: null, deliveryContacts: [{ name: 'คุณวิชัย ตัวอย่าง', role: 'โฟร์แมน', phone: '081-234-5678', contactId: 5 }],
  note: null, ...over,
});

// The app puts these choices in the ⋯ menu of การขนส่ง; the store behind them is what is under test.
function NameModeSwitch() {
  const mode = useNameMode();
  return <div role="radiogroup">{NAME_MODES.map(([value, label]) => <button key={value} type="button" role="radio" aria-checked={mode === value} onClick={() => setNameMode(value)}>{label}</button>)}</div>;
}

function Home({ userId, rounds }) {
  useNameModeOwner(userId);
  return (
    <>
      <NameModeSwitch />
      {rounds.map((r) => <RoundText key={r.roundId} round={r} />)}
    </>
  );
}

const headline = () => screen.getAllByTestId('round-headline').map((el) => el.textContent);

// Node's own global localStorage is broken here (see quotationPrefs.test.js): stub it.
function memoryStorage() {
  const map = new Map();
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => { map.set(k, String(v)); }, removeItem: (k) => { map.delete(k); } };
}

describe('RoundText (feedback #119)', () => {
  beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('leads with the tax invoice name, then the project, then where and whom', () => {
    render(<RoundText round={round({ invoiceNumber: 'IV2601234' })} />);
    expect(headline()).toEqual(['บริษัท ตัวอย่างค้าปลีก จำกัด']);
    expect(screen.getByText(/^IV2601234 · PR-2026-0013-1 · คำขอส่งของ ครั้งที่ 2/)).toBeTruthy(); // feedback #120
    expect(screen.getByText('โครงการ Mega Bangna Retail')).toBeTruthy();
    expect(screen.getByTestId('round-where').textContent).toBe('39 ถ.บางนา–ตราด บางพลี สมุทรปราการ · คุณวิชัย ตัวอย่าง');
  });

  it('falls back to the project name, then the code; says when there is no project or no place', () => {
    render(<RoundText round={round({ roundId: 1, customerName: null, deliveryAddress: null, deliveryContacts: [] })} />);
    render(<RoundText round={round({ roundId: 2, customerName: null, projectName: null })} />);
    expect(headline()).toEqual(['Mega Bangna Retail', 'PR-2026-0013-1']);
    expect(screen.getByText('ไม่มีชื่อโครงการ')).toBeTruthy();
    expect(screen.getAllByTestId('round-where')[0].textContent).toBe('ยังไม่ระบุที่ส่ง · ดูหมายเหตุ');
  });

  it('a pickup says so in place of an address', () => {
    render(<RoundText round={round({ customerPickup: true })} />);
    expect(screen.getByTestId('round-where').textContent).toBe('ลูกค้ามารับเอง');
  });

  it('the แสดงชื่อ switch swaps the lead name for every list and is kept per person', () => {
    const rounds = [round(), round({ roundId: 2, customerName: 'คุณสมศรี ตัวอย่าง', projectName: null })];
    render(<Home userId={7} rounds={rounds} />);
    expect(headline()).toEqual(['บริษัท ตัวอย่างค้าปลีก จำกัด', 'คุณสมศรี ตัวอย่าง']);
    act(() => { fireEvent.click(screen.getByRole('radio', { name: 'ชื่อโครงการ' })); });
    expect(headline()).toEqual(['Mega Bangna Retail', 'คุณสมศรี ตัวอย่าง']);
    expect(screen.getByText('บริษัท ตัวอย่างค้าปลีก จำกัด')).toBeTruthy(); // the other name moves to the second line
    cleanup();

    render(<Home userId={7} rounds={rounds} />);
    expect(screen.getByRole('radio', { name: 'ชื่อโครงการ' }).getAttribute('aria-checked')).toBe('true');
    cleanup();
    render(<Home userId={8} rounds={rounds} />);
    expect(screen.getByRole('radio', { name: 'ชื่อออกใบกำกับ' }).getAttribute('aria-checked')).toBe('true');
  });
});

describe('stopsText: คัดลอกทุกจุดส่งไปส่ง LINE คนขับ', () => {
  it('heads with date, slot, vehicle type and driver, then lists every stop still on the trip (not a delayed one)', () => {
    const trip = {
      deliveryDate: '2026-12-09', route: null, timeSlot: 'เช้า', vehicleType: 'รถ 6 ล้อ (ธรรมดา)', driver: 'คุณทดลอง', vehicle: null,
      rounds: [
        round({ deliveryAddress: '88 ซ.บางนา–ตราด 25 เขตบางนา', deliveryMapUrl: 'https://maps.app.goo.gl/abc',
          deliveryContacts: [{ name: 'คุณอรุณ ตัวอย่าง', role: null, phone: '089-765-4321', contactId: null }], note: 'เข้าทางลานจอดด้านหลัง' }),
        round({ roundId: 3, customerName: 'ร้านเลื่อนส่ง ตัวอย่าง', state: 'DELAYED' }),
        round({ roundId: 2, customerName: 'คุณประเสริฐ ตัวอย่าง', deliveryAddress: null, deliveryContacts: [], note: null }),
      ],
    };
    expect(stopsText(trip)).toBe([
      'รอบรถ 9 ธ.ค. 2569 · เช้า · รถ 6 ล้อ (ธรรมดา) · คนขับ คุณทดลอง',
      '',
      '1. บริษัท ตัวอย่างค้าปลีก จำกัด',
      'ที่อยู่: 88 ซ.บางนา–ตราด 25 เขตบางนา',
      'แผนที่: https://maps.app.goo.gl/abc',
      'ติดต่อ: คุณอรุณ ตัวอย่าง 089-765-4321',
      'หมายเหตุ: เข้าทางลานจอดด้านหลัง',
      '',
      '2. คุณประเสริฐ ตัวอย่าง',
      'ที่อยู่: ยังไม่ระบุ ดูหมายเหตุ',
    ].join('\n'));
  });
});

describe('scheduleRows: one row per job, every address kept', () => {
  it('lists each distinct address of a job on a trip with its own map link', () => {
    const r = (roundId, deliveryAddress, deliveryMapUrl) => ({ roundId, ticketId: 9, customerName: 'ลูกค้า', invoiceNumber: `IV-${roundId}`, deliveryAddress, deliveryMapUrl, state: 'PLANNED' });
    const rows = scheduleRows([{ id: 1, status: 'OPEN', deliveryDate: '2026-12-20', rounds: [r(1, 'ที่อยู่ A', null), r(2, 'ที่อยู่ B', 'https://maps.example/b'), r(3, 'ที่อยู่ A', null)] }]);
    expect(rows).toHaveLength(1);
    expect(rows[0].places.map((p) => p.address)).toEqual(['ที่อยู่ A', 'ที่อยู่ B']);
    expect(rows[0].places[1].map).toBe('https://maps.example/b');
    expect(rows[0].invoices).toEqual(['IV-1', 'IV-2', 'IV-3']);
  });

  it('shows every distinct invoice name of a job on a trip, and falls back when none has one', () => {
    const r = (roundId, customerName) => ({ roundId, ticketId: 9, customerName, projectName: 'โครงการตัวอย่าง', displayCode: 'Q-1', state: 'PLANNED' });
    const trip = (rounds) => ({ id: 1, status: 'OPEN', deliveryDate: '2026-12-20', rounds });
    expect(scheduleRows([trip([r(1, 'บริษัท ก จำกัด'), r(2, 'บริษัท ข จำกัด'), r(3, 'บริษัท ก จำกัด')])])[0].names).toEqual(['บริษัท ก จำกัด', 'บริษัท ข จำกัด']);
    expect(scheduleRows([trip([r(1, null), r(2, null)])])[0].names).toEqual(['โครงการตัวอย่าง']);
  });
});
