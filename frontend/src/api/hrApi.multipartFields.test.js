import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './hrApi.js';

// A hand-built FormData silently drops any field nobody appended, and the mock never notices.
describe('multipart bodies carry every field the endpoint reads', () => {
  let fetchMock;

  beforeEach(() => {
    fetchMock = vi.fn(async () => new Response('{}', {
      status: 200, headers: { 'content-type': 'application/json' },
    }));
    globalThis.fetch = fetchMock;
  });

  const sentForm = () => fetchMock.mock.calls[0][1].body;
  const leave = {
    leaveTypeCode: 'PERSONAL', startDate: '2026-10-01', endDate: '2026-10-01', reason: 'x', attachmentFile: null,
  };

  it('leave.create sends the purpose and the emergency flag', async () => {
    await api.leave.create({ ...leave, purposeCode: 'WEDDING', requestedAsEmergency: true });

    expect(sentForm().get('purposeCode')).toBe('WEDDING');
    expect(sentForm().get('requestedAsEmergency')).toBe('true');
  });

  it('leave.create sends an unticked flag as false and leaves out the nulls', async () => {
    await api.leave.create({ ...leave, purposeCode: null, requestedAsEmergency: false });
    expect(sentForm().has('purposeCode')).toBe(false);
    expect(sentForm().get('requestedAsEmergency')).toBe('false');

    fetchMock.mockClear();
    await api.leave.create({ ...leave, purposeCode: null, requestedAsEmergency: null });
    expect(sentForm().has('requestedAsEmergency')).toBe(false);
  });

  it('commissions.create sends withholding tax and overpayment', async () => {
    await api.commissions.create({
      invoiceNumber: 'IV-1', invoiceDate: '2026-10-01', grossAmount: 100,
      withholdingTax: 3, overpayment: 4, invoiceAttachment: new Blob(['x']),
    });

    expect(sentForm().get('withholdingTax')).toBe('3');
    expect(sentForm().get('overpayment')).toBe('4');
  });
});
