import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useDecisionGroups } from './DecisionGroups.jsx';

globalThis.React = React;

const rows = [
  { id: 1, status: 'APPROVED', reviewedAt: '2026-11-30T18:00:00Z' }, // already 1 December in Bangkok
  { id: 2, status: 'SUBMITTED', requestedAt: '2026-12-02T03:00:00Z' },
  { id: 3, status: 'REJECTED', reviewedAt: '2026-10-05T03:00:00Z' },
];

function List({ enabled = true }) {
  const group = useDecisionGroups(rows, { isPending: (r) => r.status === 'SUBMITTED', enabled });
  return <div>{group((r) => <p key={r.id} data-testid="row">{r.id}</p>)}</div>;
}

describe('useDecisionGroups (spec 0035)', () => {
  it('opens on รอตัดสิน and folds the decided requests to one line per Bangkok month', () => {
    render(<List />);
    expect(screen.getByTestId('decision-head-pending').textContent).toBe('รอตัดสิน 1');
    expect(screen.getAllByTestId('row').map((p) => p.textContent)).toEqual(['2']);
    expect(screen.getByTestId('decision-month-2026-12').textContent).toBe('ธันวาคม 2569 · 1 รายการ');
    fireEvent.click(screen.getByTestId('decision-month-2026-10'));
    expect(screen.getAllByTestId('row').map((p) => p.textContent)).toEqual(['2', '3']);
  });

  it('gives the plain list back while a status filter is on', () => {
    render(<List enabled={false} />);
    expect(screen.getAllByTestId('row').map((p) => p.textContent)).toEqual(['1', '2', '3']);
    expect(screen.queryByTestId('decision-head-pending')).toBeNull();
  });
});
