import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { NextStepCard } from './NextStepCard.jsx';

const step = (no, state, over = {}) => ({
  key: `s${no}`, no, phase: no <= 9 ? 1 : 5, phaseLabel: no <= 9 ? 'เฟส 1 เสนอราคา' : 'เฟส 5 ขอส่ง / ใบกำกับ', label: `ขั้น${no}`,
  lane: no === 12 ? 'warehouse' : 'sales', state, doneAt: null, doneByName: null, blockedBy: state === 'CURRENT' ? 'รอของ' : null, link: `/tickets/1?tab=money`, ...over,
});
const path = { ticketId: 1, total: 18, done: 9, current: 10, steps: Array.from({ length: 18 }, (_, i) => step(i + 1, i < 9 ? 'DONE' : i === 9 ? 'CURRENT' : 'WAITING')) };

function show(props) {
  return render(<MemoryRouter><NextStepCard title="ออกใบแจ้งหนี้" path={path} {...props} /></MemoryRouter>);
}

describe('NextStepCard with the job path', () => {
  it('keeps the stage words for a paused or lost job', () => {
    show({ stageText: true });
    expect(screen.getByTestId('next-step-title').textContent).toBe('ออกใบแจ้งหนี้');
    expect(screen.queryByText('รอของ')).toBeNull();
  });

  it('prints step, phase and blocker from the path, and opens the matrix then hides it', () => {
    show({});
    expect(screen.getByTestId('status-step').textContent).toBe('ขั้น 10 จาก 18 · เฟส 5 ขอส่ง / ใบกำกับ');
    expect(screen.getByText('รอของ')).toBeTruthy();
    // title is the current step, ถัดไป the next waiting one, ผู้ทำต่อ the current step's lane
    expect(screen.getByTestId('next-step-title').textContent).toBe('ขั้น10');
    expect(screen.getByText('ขั้น11')).toBeTruthy();
    expect(screen.getByText('เซลล์ หรือ Sales Support')).toBeTruthy();
    expect(screen.queryByTestId('path-matrix')).toBeNull();
    fireEvent.click(screen.getByTestId('view-all-steps'));
    expect(screen.getByTestId('path-matrix')).toBeTruthy();
    expect(screen.getByTestId('path-step-10').getAttribute('data-state')).toBe('CURRENT');
    expect(screen.getByTestId('path-step-10').getAttribute('href')).toBe('/tickets/1?tab=money');
    fireEvent.click(screen.getByTestId('view-all-steps'));
    expect(screen.queryByTestId('path-matrix')).toBeNull();
  });

  it('on a phone folds the done steps and starts at the current one', () => {
    show({ isPhone: true });
    fireEvent.click(screen.getByTestId('view-all-steps'));
    expect(screen.getByText('ทำแล้ว 9 ขั้น')).toBeTruthy();
    expect(screen.queryByTestId('path-step-3')).toBeNull();
    expect(screen.getByTestId('path-step-10').getAttribute('aria-current')).toBe('step');
    fireEvent.click(screen.getByTestId('path-done-toggle'));
    expect(screen.getByTestId('path-step-3')).toBeTruthy();
  });
});
