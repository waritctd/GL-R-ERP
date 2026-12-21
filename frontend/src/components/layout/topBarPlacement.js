// Where a visible menu item sits on the desktop top bar (design board NV5). Visibility is AppShell's `show`
// and lockdown rules; nothing here adds or removes access. Anything a profile does not place goes under
// เพิ่มเติม in its own launcher section, so no item can become unreachable.
import { isSalesSupport } from '../../app/permissions.js';

const OWN = ['leave', 'attendance', 'extra', 'profile', 'taxAllowance'];
const OWN_PROFILE_ONLY = ['profile', 'taxAllowance'];

const PROFILES = {
  rep: {
    labels: { home: 'หน้าแรก' },
    bar: ['home', 'taxInvoices', 'deals', 'quotations', 'catalog', 'visits'],
    more: [['งานขาย', ['prQueue', 'shipping', 'commissions']]],
    mine: OWN,
  },
  // Sales Support (RV7): six items. คิวขอราคา and นัดเข้าพบ sit under เพิ่มเติม; slips live inside เอกสารขาย; no ค่าคอมมิชชัน.
  support: {
    labels: { home: 'งานวันนี้' },
    bar: ['home', 'deals', 'quotations', 'shipping', 'taxInvoices'],
    more: [['งานขาย', ['catalog', 'prQueue', 'visits']]],
    mine: OWN,
  },
  manager: {
    labels: { home: 'งานวันนี้' },
    bar: ['home', 'deals', 'quotations', 'shipping', 'taxInvoices'],
    more: [
      ['งานขาย', ['catalog', 'prQueue', 'visits', 'commissions']],
      ['ราคา', ['ceoSettings', 'priceImport']],
      ['บุคคล', ['payroll', 'insights', 'activity']],
    ],
    mine: OWN,
  },
  ceo: {
    labels: { home: 'หน้าแรก' },
    bar: ['home', 'deals', 'quotations', 'commissions', 'prQueue'],
    more: [
      ['งานขาย', ['visits', 'shipping', 'catalog']],
      ['ราคา', ['ceoSettings', 'priceImport']],
      ['บุคคล', ['payroll', 'insights', 'activity']],
    ],
    mine: OWN,
  },
  import: {
    labels: { home: 'งานนำเข้า' },
    bar: ['home', 'prQueue', 'priceImport', 'shipping'],
    more: [['อ้างอิง', ['deals', 'catalog']]],
    mine: OWN,
  },
  account: {
    labels: { home: 'ภาพรวมการเงิน' },
    bar: ['home', 'finance', 'taxInvoices', 'express', 'quotations'],
    more: [['อ้างอิง', ['deals', 'commissions']]],
    mine: OWN,
  },
  hr: {
    labels: { leave: 'การลา' },
    bar: ['hr', 'employees', 'payroll', 'profileRequests', 'leave'],
    more: [
      ['ตรวจสอบ', ['taxReview', 'insights']],
      ['ตั้งค่า', ['calendar', 'leavePolicy']],
    ],
    // `leave` is on the bar as การลา and, under its own name, in the avatar menu too (as drawn).
    mine: OWN,
  },
  warehouse: {
    bar: ['shipping', 'leave', 'attendance', 'extra'],
    more: [],
    mine: OWN_PROFILE_ONLY,
  },
  staff: {
    labels: { home: 'หน้าแรก' },
    bar: ['home', 'taxInvoices', 'leave', 'attendance', 'extra'],
    more: [['ทีมของฉัน', ['teamOt', 'teamLeave', 'team']]],
    mine: OWN_PROFILE_ONLY,
  },
};

// Bar entries that are not work: the personal pages, and `/` unless the user has a work landing of their own.
const PERSONAL = ['leave', 'attendance', 'extra'];

function roleProfile(user) {
  if (isSalesSupport(user)) return 'support';
  if (user.role === 'sales') return 'rep';
  if (user.role === 'sales_manager') return 'manager';
  if (user.role === 'ceo') return 'ceo';
  return ['import', 'account', 'hr', 'warehouse'].includes(user.role) ? user.role : 'staff';
}

/** Under the release lockdown a role keeps its own bar (items are already filtered), unless no work link is left. */
export function topBarProfile(user, { locked, ownLanding, items }) {
  const name = roleProfile(user);
  if (!locked) return name;
  const works = PROFILES[name].bar.some((id) => !PERSONAL.includes(id)
    && (id !== 'home' || ownLanding)
    && items.some((item) => item.id === id));
  return works ? name : 'staff';
}

const DESK_ICONS = {
  home: 'home', hr: 'home', deals: 'list', quotations: 'fileText', visits: 'calendarPlain', catalog: 'search',
  prQueue: 'tag', shipping: 'truck', commissions: 'circleDollar', finance: 'circleDollar', express: 'upload', taxInvoices: 'fileText',
  ceoSettings: 'tag', priceImport: 'fileText', payroll: 'circleDollar', insights: 'list', activity: 'fileText',
  taxReview: 'fileText', calendar: 'calendarPlain', leavePolicy: 'fileText', employees: 'users',
  profileRequests: 'clipboard', leave: 'calendarPlain', attendance: 'clock', extra: 'circleDollar',
  profile: 'userRound', taxAllowance: 'calculator', teamOt: 'clock', teamLeave: 'clipboard', team: 'users',
};

export function arrangeTopBar(items, profileName, sections) {
  const profile = PROFILES[profileName];
  const named = (item, labels) => ({
    ...item,
    label: labels?.[item.id] ?? item.label,
    deskIcon: DESK_ICONS[item.id] ?? item.icon,
  });
  const byId = new Map(items.map((item) => [item.id, item]));
  const pick = (ids, labels) => ids.filter((id) => byId.has(id)).map((id) => named(byId.get(id), labels));

  const bar = pick(profile.bar, profile.labels);
  const mine = pick(profile.mine);
  const placed = new Set([...profile.bar, ...profile.mine, ...profile.more.flatMap(([, ids]) => ids)]);
  const sectionLabel = (item) => sections.find((section) => section.key === item.group)?.label ?? 'อื่น ๆ';

  const group = (groups, list) => {
    for (const item of list) {
      const label = sectionLabel(item);
      const existing = groups.find((entry) => entry.label === label);
      if (existing) existing.items.push(item);
      else groups.push({ label, items: [item] });
    }
    return groups;
  };
  const base = () => group(
    profile.more.map(([label, ids]) => ({ label, items: pick(ids) })),
    items.filter((item) => !placed.has(item.id)).map((item) => named(item)),
  );
  const withOverflow = (overflow) => group(base(), overflow).filter((entry) => entry.items.length > 0);

  // One entry per name for the page finder: the same page under two names stays findable by both.
  const all = [...bar, ...withOverflow([]).flatMap((entry) => entry.items), ...mine]
    .filter((item, index, list) => list.findIndex((other) => other.label === item.label) === index)
    .map((item, index) => ({ ...item, id: `${item.id}-${index}` }));

  return { bar, mine, withOverflow, all };
}
