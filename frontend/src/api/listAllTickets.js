import { api } from './index.js';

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
