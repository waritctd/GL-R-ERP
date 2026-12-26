import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { QuarterStepper } from './QuarterStepper.jsx';

describe('QuarterStepper', () => {
  it('names the quarter, steps back, and never steps past the newest quarter', () => {
    const onChange = vi.fn();
    render(<QuarterStepper value="2026-Q4" max="2026-Q4" onChange={onChange} />);

    expect(screen.getByText('Q4/69')).toBeTruthy();
    expect(screen.getByText(/ต\.ค\. – ธ\.ค\. 2569/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'ไตรมาสถัดไป' }).disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'ไตรมาสก่อนหน้า' }));
    expect(onChange).toHaveBeenCalledWith('2026-Q3');
  });

  it('steps forward again from an older quarter', () => {
    const onChange = vi.fn();
    render(<QuarterStepper value="2026-Q1" max="2026-Q4" onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'ไตรมาสถัดไป' }));
    expect(onChange).toHaveBeenCalledWith('2026-Q2');
  });
});
