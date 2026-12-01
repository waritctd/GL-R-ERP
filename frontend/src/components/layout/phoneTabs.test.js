import { describe, expect, it } from 'vitest';
import { activeTabId, defaultPhoneBar, phoneTabs } from './phoneTabs.js';

const nav = (...paths) => paths.map((path) => ({ id: path, path, label: `หน้า${path}` }));

describe('phoneTabs', () => {
  it('falls back to the employee set when a drawn tab is locked away', () => {
    expect(phoneTabs({ role: 'sales' }, nav('/tickets', '/quotations', '/leave')).map((t) => t.label)).toEqual(['งาน', 'ใบเสนอราคา', 'แจ้งเตือน', 'เมนู']);
    // Release lockdown keeps only self-service items: no /tickets, so the rep gets หน้าหลัก / ลา.
    expect(phoneTabs({ role: 'sales' }, nav('/leave')).map((t) => t.label)).toEqual(['หน้าหลัก', 'ลา', 'แจ้งเตือน', 'เมนู']);
    expect(phoneTabs({ role: 'employee' }, []).map((t) => t.label)).toEqual(['หน้าหลัก', 'แจ้งเตือน', 'เมนู']);
  });

  it('names the bar and lights the tab from the path', () => {
    const tabs = phoneTabs({ role: 'sales' }, nav('/tickets', '/quotations'));
    const menu = nav('/tickets', '/payroll');
    expect(defaultPhoneBar('/tickets', tabs, menu)).toEqual({ title: 'งาน' });
    expect(defaultPhoneBar('/tickets/13', tabs, menu)).toEqual({ back: { to: '/tickets', label: 'งาน' } });
    expect(defaultPhoneBar('/payroll', tabs, menu)).toEqual({ title: 'หน้า/payroll', back: { to: '/menu', label: 'เมนู' } });
    expect(defaultPhoneBar('/whats-new', tabs, menu)).toEqual({ back: { label: 'กลับ' } });
    expect(defaultPhoneBar('/menu', tabs, menu)).toBeNull();
    expect(activeTabId('/', tabs)).toBe('deals');
    expect(activeTabId('/payroll', tabs)).toBe('menu');
  });
});
