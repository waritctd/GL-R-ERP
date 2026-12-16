import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../api/index.js';
import { GoodsIssueForm, lineNumberProblem } from './GoodsIssue.jsx';

globalThis.React = React;

vi.mock('../../api/index.js', async (importOriginal) => ({
  ...(await importOriginal()),
  api: { goodsIssues: { jobs: vi.fn(), prefill: vi.fn(), issue: vi.fn() } },
}));

afterEach(cleanup);

const JOB = { requestId: 77, ticketId: 5, ticketCode: 'DL-2026-0099', roundNo: 1, customerName: 'บริษัท ตัวอย่าง จำกัด', invoiceNumber: 'IV2612-0099', projectName: 'โครงการตัวอย่าง', status: 'INVOICED' };

describe('GoodsIssue form', () => {
  it('the picker searches the server for jobs (any page, delivered ones too) and fills the form from the chosen one', async () => {
    api.goodsIssues.jobs.mockImplementation(async (q) => ({ jobs: q ? [JOB] : [] }));
    api.goodsIssues.prefill.mockResolvedValue({ deliveryRequestId: 77, customerName: 'บริษัท ตัวอย่าง จำกัด', customerTaxId: null, customerAddress: null, contactName: null,
      projectRef: 'DL-2026-0099', qtNumber: null, salespersonName: null, invoiceNumber: 'IV2612-0099', paymentTerms: 'UNSPECIFIED', creditDays: null, note: null,
      lines: [{ itemId: 1, itemCode: 'A', description: 'กระเบื้อง', boxes: null, qtyOrdered: 20, qtyIssued: 0, unitPrice: 100, packPrice: null, note: null }] });
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><GoodsIssueForm onClose={() => {}} onIssued={() => {}} /></QueryClientProvider>);
    fireEvent.change(await screen.findByTestId('gi-job-search'), { target: { value: 'IV2612' } });
    await waitFor(() => expect(api.goodsIssues.jobs).toHaveBeenCalledWith('IV2612'));
    const option = await screen.findByRole('option', { name: /IV2612-0099/ });
    fireEvent.change(screen.getByTestId('gi-job'), { target: { value: option.value } });
    expect((await screen.findByTestId('gi-customerName')).value).toBe('บริษัท ตัวอย่าง จำกัด');
    expect(screen.getByTestId('gi-unitPrice-0').value).toBe('100');
  });

  it('refuses a number the columns cannot hold, with too many decimals, or that would round to nothing — the same limits as the server', () => {
    const ok = { qtyOrdered: '20', qtyIssued: '0', boxes: '', unitPrice: '305.5', packPrice: '' };
    expect(lineNumberProblem(ok, 1)).toBeNull();
    expect(lineNumberProblem({ ...ok, qtyOrdered: '100000' }, 1)).toContain('ต้องไม่เกิน');
    expect(lineNumberProblem({ ...ok, qtyOrdered: '0.004' }, 2)).toContain('ทศนิยม');
    expect(lineNumberProblem({ ...ok, unitPrice: '1.00001' }, 1)).toContain('ทศนิยม');
    expect(lineNumberProblem({ ...ok, packPrice: '1.005' }, 1)).toContain('ทศนิยม');
    expect(lineNumberProblem({ ...ok, unitPrice: '1000000' }, 1)).toContain('ต้องไม่เกิน');
  });
});
