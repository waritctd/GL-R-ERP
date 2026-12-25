import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';

export function dedupeById(...lists) {
  const seen = new Map();
  lists.flat().forEach((ticket) => {
    if (ticket && !seen.has(ticket.id)) seen.set(ticket.id, ticket);
  });
  return [...seen.values()];
}

/** Every row of GET /api/tickets for `params`: the server caps a page at 500, so the rest is fetched one page at a
 * time. Any failed or short page throws, so a partial list is never shown as complete. A job created between two
 * requests shifts a row onto the next page, hence the dedupe. */
export async function listAllTickets(params) {
  const first = await api.tickets.list(params);
  const pages = [first.tickets ?? []];
  const size = first.size;
  let total = first.total;
  for (let page = 1; size > 0 && page * size < total; page += 1) {
    const next = await api.tickets.list({ ...params, page, size });
    total = next.total;
    // Empty although the server still counts rows here: no message, so each screen shows its own load error.
    if (!next.tickets?.length && page * size < total) throw new Error();
    pages.push(next.tickets ?? []);
  }
  return dedupeById(...pages);
}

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

/** The account role's scoped ticket list plus CLOSED_PAID deals (outside that scope today), toasting on a load error.
 * Its own query keys: these hold every page, the other screens' list keys hold the first page only. */
export function useAccountTickets(showToast) {
  const scopedQuery = useQuery({
    queryKey: queryKeys.accountTicketList(''),
    queryFn: () => listAllTickets({}),
  });
  const closedPaidQuery = useQuery({
    queryKey: queryKeys.accountTicketList('CLOSED_PAID'),
    queryFn: () => listAllTickets({ salesStage: 'CLOSED_PAID' }),
  });

  useEffect(() => {
    const error = scopedQuery.error || closedPaidQuery.error;
    if (error) showToast?.('error', error.message || 'โหลดข้อมูลไม่สำเร็จ');
  }, [scopedQuery.error, closedPaidQuery.error, showToast]);

  return { scopedQuery, closedPaidQuery };
}
