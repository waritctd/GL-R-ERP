import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { dedupeById, listAllTickets } from '../../api/listAllTickets.js';
import { queryKeys } from '../../api/queryKeys.js';

export function rowAmount(ticket) {
  const outstanding = Number(ticket.amountOutstanding ?? 0);
  return outstanding > 0 ? outstanding : Number(ticket.amountPayable ?? 0);
}

/** The same two lists /finance shows (the account-scoped one plus CLOSED_PAID), narrowed by the server's `q` (code,
 * title, customer, project, document numbers). The server applies the role scope first, so a search only ever finds
 * deals the viewer may already list. `term` is the debounced, trimmed text; blank leaves both queries off. */
export function useFinanceSearch(term) {
  const run = (stage) => ({
    queryKey: queryKeys.financeSearch(term, stage),
    queryFn: () => listAllTickets(stage ? { q: term, salesStage: stage } : { q: term }),
    enabled: term !== '',
  });
  const scopedQuery = useQuery(run(''));
  const closedPaidQuery = useQuery(run('CLOSED_PAID'));
  return {
    tickets: dedupeById(scopedQuery.data ?? [], closedPaidQuery.data ?? []),
    loading: term !== '' && (scopedQuery.isLoading || closedPaidQuery.isLoading),
    error: scopedQuery.error || closedPaidQuery.error,
    refetch: () => { scopedQuery.refetch(); closedPaidQuery.refetch(); },
  };
}

/** The account role's scoped ticket list plus CLOSED_PAID deals (outside that scope today), toasting on a load error. */
export function useAccountTickets(showToast) {
  const scopedQuery = useQuery({
    queryKey: queryKeys.ticketList(''),
    queryFn: () => listAllTickets({}),
  });
  const closedPaidQuery = useQuery({
    queryKey: queryKeys.ticketList('CLOSED_PAID'),
    queryFn: () => listAllTickets({ salesStage: 'CLOSED_PAID' }),
  });

  useEffect(() => {
    const error = scopedQuery.error || closedPaidQuery.error;
    if (error) showToast?.('error', error.message || 'โหลดข้อมูลไม่สำเร็จ');
  }, [scopedQuery.error, closedPaidQuery.error, showToast]);

  return { scopedQuery, closedPaidQuery };
}
