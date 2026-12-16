// What speed:time opens, who opens it, and when a screen counts as ready (spec 0025, "How each screen is timed").
//
// `ready` is the sign for each size. With `figure`, the element must also hold a digit, because some cards show a
// dash until their number arrives. On top of the sign, nothing may still be loading (see time.mjs).
// `click` starts the clock on a loaded form instead of on opening the address.

const ROW = { desktop: 'tbody tr.data-row:not([aria-hidden="true"])', phone: 'ul.record-card-list:not([aria-label]) > li.record-card' };

export const SCREENS = [
  {
    name: 'jobs-sales',
    title: 'The งาน list',
    role: 'sales',
    path: '/tickets',
    ready: { desktop: '[data-testid^="board-card-"]', phone: '[data-testid^="phone-deal-"]' },
  },
  {
    name: 'jobs-ceo',
    title: 'The งาน list',
    role: 'ceo',
    path: '/tickets',
    ready: { desktop: '[data-testid^="board-card-"]', phone: '[data-testid^="phone-deal-"]' },
  },
];
export { ROW };
