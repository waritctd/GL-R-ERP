import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Modal } from './Modal.jsx';

describe('Modal', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is a centred dialog with a close button off the phone, a bottom sheet with ยกเลิก on it', () => {
    const onClose = vi.fn();
    const desk = render(<Modal title="พักงาน" onClose={onClose}>เนื้อหา</Modal>);
    expect(screen.getByRole('dialog').dataset.placement).toBe('center');
    expect(screen.getByRole('button', { name: 'ปิด' })).toBeTruthy();
    desk.unmount();

    vi.stubGlobal('matchMedia', (query) => ({ matches: query === '(max-width: 720px)', addEventListener: () => {}, removeEventListener: () => {} }));
    render(<Modal title="พักงาน" onClose={onClose}>เนื้อหา</Modal>);
    expect(screen.getByRole('dialog').dataset.placement).toBe('sheet');
    expect(screen.queryByRole('button', { name: 'ปิด' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'ยกเลิก' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('drops a footer button that only closes, on the sheet: the header already has ยกเลิก', () => {
    vi.stubGlobal('matchMedia', (query) => ({ matches: query === '(max-width: 720px)', addEventListener: () => {}, removeEventListener: () => {} }));
    const onClose = vi.fn();
    const footer = <><button type="button" onClick={onClose}>ปิดหน้าต่าง</button><button type="button">บันทึก</button></>;
    render(<Modal title="พักงาน" onClose={onClose} footer={footer}>เนื้อหา</Modal>);
    expect(screen.queryByRole('button', { name: 'ปิดหน้าต่าง' })).toBeNull();
    expect(screen.getByRole('button', { name: 'บันทึก' })).toBeTruthy();
  });
});
