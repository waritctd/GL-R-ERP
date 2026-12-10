import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ProfilePage } from './ProfilePage.jsx';

globalThis.React = React;

// Task 4: SIGNATURE_CARD_ROLES now includes 'sales', so SignatureCard mounts for the existing 'sales' fixtures
// below too.
vi.mock('../../api/index.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    api: {
      ...actual.api,
      salaryDocuments: { myMonths: vi.fn().mockResolvedValue({ employeeId: 9, months: [], signer: null }) },
      employees: {
        hasSignature: vi.fn().mockResolvedValue(false),
        getSignature: vi.fn((id) => `/api/employees/${id}/signature`),
        uploadSignature: vi.fn(),
        deleteSignature: vi.fn(),
      },
    },
  };
});

const employee = { nameTh: 'ทดสอบ พนักงาน', nameEn: 'Test Employee', code: 'E001' };

function renderProfilePage(user, profileRequests = []) {
  // TaxAllowanceSummaryPanel (always rendered on this page) calls useNavigate, so it needs a Router ancestor
  // even though this test never navigates. QueryClientProvider is needed by SignatureCard (see the mock comment
  // above) whenever it mounts.
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <ProfilePage
          user={user}
          employee={employee}
          profileRequests={profileRequests}
          onCreateRequest={vi.fn()}
          taxAllowanceSummary={undefined}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

// The "ขอแก้ไข" affordance is identity-gated (canRequestChange = !!user.employeeId), not role-gated — see
// ProfilePage.jsx and ProfileRequestController#create, which the frontend gate mirrors.
describe('ProfilePage change-request affordance', () => {
  it('shows "ขอแก้ไข" for a non-employee role that IS linked to an employee record', () => {
    renderProfilePage({ role: 'sales', employeeId: 9 });

    expect(screen.getAllByRole('button', { name: 'ขอแก้ไข' }).length).toBeGreaterThan(0);
  });

  it('hides "ขอแก้ไข" for a user with no employeeId, regardless of role', () => {
    renderProfilePage({ role: 'sales', employeeId: null });

    expect(screen.queryByRole('button', { name: 'ขอแก้ไข' })).toBeNull();
    // The empty-state hint that names the button must not dangle either.
    expect(screen.queryByText('กด "ขอแก้ไข" ที่ข้อมูลติดต่อด้านบนเพื่อส่งคำขอ')).toBeNull();
  });
});

// Task 4: a sales rep now draws in the quotation's ผู้พิมพ์/พนักงานขาย slots too, so SIGNATURE_CARD_ROLES was
// widened to include 'sales' -- EmployeeSignatureService#upload already permits "self" regardless of role,
// this was purely a frontend gate lagging the backend's actual capability.
describe('ProfilePage signature card role gate', () => {
  it('shows the signature card for role "sales" (widened in this change)', () => {
    renderProfilePage({ role: 'sales', employeeId: 9 });

    expect(screen.getByText('ลายเซ็นสำหรับใบเสนอราคา')).toBeTruthy();
  });

  it('still hides the signature card for a role with no slot in the signature block', () => {
    renderProfilePage({ role: 'hr', employeeId: 2 });
    expect(screen.queryByText('ลายเซ็นสำหรับใบเสนอราคา')).toBeNull();
  });
});

describe('ProfilePage desktop layout', () => {
  it('shows the latest request per field and keeps the older ones in the history table', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    const request = { fieldKey: 'phone', fieldLabel: 'เบอร์โทรศัพท์', oldValue: '080', status: 'rejected' };
    renderProfilePage({ role: 'hr', employeeId: 2 }, [
      { ...request, id: 1, newValue: '081-old', requestedAt: '2026-01-01' },
      { ...request, id: 2, newValue: '082-new', requestedAt: '2026-02-01' },
    ]);

    expect(screen.getByText('ค่าใหม่ 082-new')).toBeTruthy();
    expect(screen.queryByText('ค่าใหม่ 081-old')).toBeNull();
    expect(screen.getByText('081-old')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'ขอแก้ไข' })).toHaveLength(4);
    vi.unstubAllGlobals();
  });
});

describe('ProfilePage salary documents', () => {
  it('puts the panel before ข้อมูลติดต่อ for anyone linked to an employee record, and nobody else', () => {
    const { unmount } = renderProfilePage({ role: 'employee', employeeId: 9 });
    const headings = screen.getAllByRole('heading', { level: 2 }).map((node) => node.textContent);
    expect(headings.indexOf('เอกสารเงินเดือน')).toBeGreaterThanOrEqual(0);
    expect(headings.indexOf('เอกสารเงินเดือน')).toBeLessThan(headings.indexOf('ข้อมูลติดต่อ'));
    unmount();

    renderProfilePage({ role: 'employee', employeeId: null });
    expect(screen.queryByText('เอกสารเงินเดือน')).toBeNull();
  });
});
