import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../api/index.js';
import { downloadBlob } from '../../utils/download.js';
import { SalaryDocumentPanel } from './SalaryDocumentPanel.jsx';

globalThis.React = React;

vi.mock('../../utils/download.js', () => ({ downloadBlob: vi.fn() }));
vi.mock('../../api/index.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    api: {
      payroll: { downloadOwnPayslip: vi.fn() },
      salaryDocuments: {
        myMonths: vi.fn(),
        employeeMonths: vi.fn(),
        downloadMyCertificate: vi.fn(),
        downloadEmployeePayslip: vi.fn(),
        downloadEmployeeCertificate: vi.fn(),
      },
    },
  };
});

const months = [{ periodId: 11, month: '2026-11' }, { periodId: 10, month: '2026-10' }];
const pdf = new Blob(['%PDF'], { type: 'application/pdf' });

function renderPanel(props) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}><SalaryDocumentPanel {...props} /></QueryClientProvider>);
}

const monthButton = () => screen.findByRole('button', { name: /พฤศจิกายน 2569/ });
const download = () => fireEvent.click(screen.getByRole('button', { name: /^ดาวน์โหลด/ }));

describe('SalaryDocumentPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.salaryDocuments.myMonths.mockResolvedValue({ employeeId: 9, months, signer: null });
    api.salaryDocuments.employeeMonths.mockResolvedValue({
      employeeId: 5, months, signer: { nameTh: 'นางสาวตัวอย่าง ผู้ลงนาม', titleTh: 'ผู้จัดการฝ่ายบุคคล', signatureDataUrl: null },
    });
    api.payroll.downloadOwnPayslip.mockResolvedValue(pdf);
    for (const fn of ['downloadMyCertificate', 'downloadEmployeePayslip', 'downloadEmployeeCertificate']) {
      api.salaryDocuments[fn].mockResolvedValue(pdf);
    }
  });

  it('starts on the latest paid month and offers only paid months', async () => {
    renderPanel();
    fireEvent.click(await monthButton());

    expect(screen.getByRole('button', { name: 'ต.ค.' }).disabled).toBe(false);
    expect(screen.getByRole('button', { name: 'ธ.ค.' }).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'ต.ค.' }));
    download();

    await waitFor(() => expect(api.payroll.downloadOwnPayslip).toHaveBeenCalledWith(10));
    await waitFor(() => expect(downloadBlob).toHaveBeenCalled());
  });

  it('asks for a language only for the certificate, and says nothing about signature or email to the employee', async () => {
    renderPanel();
    await monthButton();
    expect(screen.queryByRole('radio', { name: 'English' })).toBeNull();

    fireEvent.click(screen.getByRole('radio', { name: /หนังสือรับรองเงินเดือน/ }));
    fireEvent.click(screen.getByRole('radio', { name: 'English' }));
    download();

    await waitFor(() => expect(api.salaryDocuments.downloadMyCertificate).toHaveBeenCalledWith(11, 'en'));
    expect(screen.queryByText(/ลงนาม|ลายมือชื่อ|อีเมล/)).toBeNull();
    expect(api.salaryDocuments.employeeMonths).not.toHaveBeenCalled();
  });

  it('issues in the name of another employee and shows whose signature goes on it', async () => {
    renderPanel({ employeeId: 5 });
    await monthButton();
    expect(screen.getByText('ลงนามโดย นางสาวตัวอย่าง ผู้ลงนาม')).toBeTruthy();
    download();
    await waitFor(() => expect(api.salaryDocuments.downloadEmployeePayslip).toHaveBeenCalledWith(5, 11));

    fireEvent.click(screen.getByRole('radio', { name: /หนังสือรับรองเงินเดือน/ }));
    download();
    await waitFor(() => expect(api.salaryDocuments.downloadEmployeeCertificate).toHaveBeenCalledWith(5, 11, 'th'));
    expect(api.salaryDocuments.myMonths).not.toHaveBeenCalled();
  });

  it('shows why the server refused', async () => {
    api.salaryDocuments.downloadMyCertificate.mockRejectedValue(new Error('ระบบยังไม่ได้ตั้งค่าผู้ลงนาม กรุณาติดต่อ HR'));
    renderPanel();
    await monthButton();
    fireEvent.click(screen.getByRole('radio', { name: /หนังสือรับรองเงินเดือน/ }));
    download();

    expect((await screen.findByRole('alert')).textContent).toContain('ยังไม่ได้ตั้งค่าผู้ลงนาม');
  });

  it('says so when no month has been paid yet', async () => {
    api.salaryDocuments.myMonths.mockResolvedValue({ employeeId: 9, months: [], signer: null });
    renderPanel();

    expect(await screen.findByText('ยังไม่มีเดือนที่จ่ายเงินเดือน')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^ดาวน์โหลด/ })).toBeNull();
  });
});
