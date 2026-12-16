// What speed:time opens, who opens it, and when a screen counts as ready (spec 0025, "How each screen is timed").
//
// `ready` is the sign for each size. With `figure`, the element must also hold a digit, because some cards show a
// dash until their number arrives. On top of the sign, nothing may still be loading (see time.mjs).
// `click` starts the clock on a loaded form instead of on opening the address.

const both = (selector) => ({ desktop: selector, phone: selector });

const JOB_CARD = { desktop: '[data-testid^="board-card-"]', phone: '[data-testid^="phone-deal-"]' };
const ROW = 'tr.data-row:not([aria-hidden="true"])';
// The phone list that stands in while loading carries an aria-label, the real one does not.
const PHONE_ROW = 'ul.record-card-list:not([aria-label]) > li.record-card';
const FIGURE = 'main .tabular-nums';

const MOST_QUOTED_JOB = `
  SELECT t.ticket_id FROM sales.ticket t
  JOIN hr.employee e ON e.employee_id = t.created_by AND e.employee_code = 'DEMO-SLS01'
  LEFT JOIN sales.quotation q USING (ticket_id)
  GROUP BY t.ticket_id ORDER BY count(q.quotation_id) DESC, t.ticket_id LIMIT 1;`;

export const SCREENS = [
  // The portal's address is the overview, so this is also the sales overview.
  { name: 'first-open', title: 'First open, the sales overview', role: 'sales', path: '/', ready: both(FIGURE), figure: true },
  { name: 'second-visit', title: 'Second visit', role: 'sales', path: '/', ready: both(FIGURE), figure: true, secondVisit: true },
  { name: 'jobs-sales', title: 'The งาน list', role: 'sales', path: '/tickets', ready: JOB_CARD },
  { name: 'jobs-ceo', title: 'The งาน list', role: 'ceo', path: '/tickets', ready: JOB_CARD },
  {
    name: 'one-job',
    title: 'One งาน page',
    role: 'sales',
    path: (ask) => `/tickets/${ask(MOST_QUOTED_JOB)}`,
    ready: both('body:has([data-testid="deal-state-header"]) [data-testid="deal-details-section"]'),
  },
  {
    name: 'quotations',
    title: 'The ใบเสนอราคา list',
    role: 'sales',
    path: '/quotations',
    ready: { desktop: ROW, phone: PHONE_ROW },
  },
  {
    name: 'money',
    title: 'การรับเงิน',
    role: 'account',
    path: '/quotations?view=finance&fin=received',
    ready: { desktop: `[data-testid="money-list"] ${ROW}`, phone: '[data-testid="money-list"] [data-testid="money-card"]' },
  },
  {
    name: 'shipping-in',
    title: 'การขนส่ง, นำของเข้า',
    role: 'import',
    path: '/fulfilment?leg=in',
    ready: { desktop: `[data-testid="rounds-section"] ${ROW}`, phone: '[data-testid="round-card"]' },
  },
  // Import cannot read these two tabs (OutboundReader.java), so the CEO opens them.
  {
    name: 'shipping-out',
    title: 'การขนส่ง, ส่งของออก',
    role: 'ceo',
    path: '/fulfilment?leg=out',
    ready: both('[data-testid="warehouse-home"] [data-testid="todo"] li'),
  },
  {
    name: 'shipping-report',
    title: 'การขนส่ง, รายงานขนส่ง',
    role: 'ceo',
    path: '/fulfilment?leg=report',
    ready: both('[data-testid^="report-row-"]'),
  },
  {
    name: 'picker-quotation',
    title: 'The งาน picker, new quotation',
    role: 'sales',
    path: '/quotations/new',
    click: both('#deal-picker'),
    ready: both('[id^="deal-option-"]'),
  },
  {
    name: 'picker-price-request',
    title: 'The งาน picker, new price request',
    role: 'sales',
    path: '/pricing-requests/new',
    // The second choice is "เลือกงานที่มีอยู่".
    click: both('[role="radiogroup"] > [role="radio"]:nth-child(2)'),
    ready: both('#pcr-job:has(option:nth-child(2))'),
  },
  { name: 'overview-ceo', title: 'The overview', role: 'ceo', path: '/', ready: both('[data-testid="rep-amount"]'), figure: true },
  { name: 'overview-manager', title: 'The overview', role: 'sales_manager', path: '/', ready: both(FIGURE), figure: true },
  {
    name: 'overview-import',
    title: 'The overview',
    role: 'import',
    path: '/',
    ready: both('[data-testid^="import-group-"] [data-testid="group-count"]'),
    figure: true,
  },
];
