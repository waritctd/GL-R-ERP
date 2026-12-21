import { Link } from 'react-router-dom';
import { APP_VERSION } from '../../app/version.js';
import { releaseLink, unreadReleaseNotices, useNotifications } from '../../features/whatsNew/releaseNoticeHooks.js';
import { releaseToShow } from '../../features/whatsNew/WhatsNewBubble.jsx';
import { cn } from '../../utils/cn.js';
import { headerRoleLabel } from '../../utils/format.js';
import { Button } from '../common/Button.jsx';
import { Icon } from '../common/Icon.jsx';
import { StatusBadge } from '../common/StatusBadge.jsx';
import { SECTIONS } from './Launcher.jsx';
import { PhoneHeader, PhoneLargeTitle, usePhoneShell } from './PhoneShell.jsx';

// The เมนู tab (M31): everything the launcher offers, in its sections, then the user's own pages and sign-out.
// It lists AppShell's navItems as they are, so every `show` and lockdown rule still applies.
const ROW = 'flex min-h-14 w-full items-center gap-3 border-0 bg-transparent px-4 py-2 text-left text-text no-underline cursor-pointer focus-visible:outline-none focus-visible:shadow-[inset_0_0_0_3px_var(--color-indigo-ring)]';

function RowBody({ icon, label, sub, badge }) {
  return (
    <>
      <span className="grid size-9 flex-none place-items-center rounded-md bg-surface-subtle text-icon-muted"><Icon name={icon} size={18} /></span>
      <span className="flex min-w-0 flex-1 flex-col">
        <b className="text-phone-md font-bold">{label}</b>
        {sub ? <small className="text-sm text-text-muted">{sub}</small> : null}
      </span>
      {badge ? <StatusBadge tone="warning">{badge}</StatusBadge> : null}
      <Icon name="chevronRight" size={18} className="flex-none text-text-muted" />
    </>
  );
}

function Group({ title, rows }) {
  if (!rows.length) return null;
  return (
    <section className="grid gap-2">
      <h2 className="m-0 px-1 text-sm font-bold text-text-secondary">{title}</h2>
      <ul className="m-0 list-none overflow-hidden rounded-md border border-border bg-surface p-0">
        {rows.map((row) => (
          <li key={row.key} className="border-t border-border-subtle first:border-t-0">
            {row.to
              ? <Link to={row.to} className={ROW}><RowBody icon={row.icon} label={row.label} sub={row.sub} badge={row.badge} /></Link>
              : <button type="button" className={ROW} onClick={row.onClick}><RowBody icon={row.icon} label={row.label} sub={row.sub} badge={row.badge} /></button>}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function PhoneMenuPage() {
  const shell = usePhoneShell();
  const unreadReleases = unreadReleaseNotices(useNotifications());
  if (!shell) return null;
  const { user, employee, navItems, accountItems, tabs, unread, onLogout, onViewAs } = shell;
  const release = unreadReleases.length ? releaseToShow(unreadReleases) : null;
  // M31's wording for the rows it names differently from the desktop bar.
  const phoneText = {
    ...(user.role === 'sales' ? { home: { label: 'หน้าหลัก', sub: 'วันนี้ของฉัน', icon: 'home' } } : null),
    extra: { sub: 'ล่วงเวลา และสวัสดิการ' },
    taxInvoices: { sub: user.canIssueTaxInvoice ? 'คำขอส่งของที่รอคุณออกใบกำกับ' : 'ดูรายการที่รอออกใบกำกับ' },
  };
  const toRow = (item) => ({ key: item.id, to: item.path, icon: item.icon, label: item.label, badge: item.badge, ...phoneText[item.id] });
  const own = [
    ...accountItems.map(toRow),
    { key: 'whatsNew', to: release ? releaseLink(release.id) : '/whats-new', icon: 'sparkles', label: 'มีอะไรใหม่', badge: release ? 'ใหม่' : null },
    // Roles whose tab bar has no แจ้งเตือน (hr, ceo, sales manager) reach the page here.
    ...(tabs.some((t) => t.id === 'notifications') ? [] : [{ key: 'notifications', to: '/notifications', icon: 'bell', label: 'การแจ้งเตือน', badge: unread || null }]),
    ...(onViewAs ? [{ key: 'viewAs', onClick: onViewAs, icon: 'users', label: 'ดูในมุมมองพนักงาน' }] : []),
  ];
  const name = employee?.nameTh || user.name;
  const profile = accountItems.find((item) => item.id === 'profile');

  return (
    <div className="grid max-w-3xl gap-4">
      <PhoneHeader hidden />
      <PhoneLargeTitle title="เมนู" />
      {profile ? (
        <Link to={profile.path} className={cn(ROW, 'rounded-md border border-border bg-surface py-3')}>
          <span className="grid size-9 flex-none place-items-center rounded-full bg-primary-bg text-primary"><Icon name="userRound" size={18} /></span>
          <span className="flex min-w-0 flex-1 flex-col">
            <b className="truncate text-phone-md font-bold">{name}</b>
            <small className="text-sm text-text-muted">{employee?.positionTh || headerRoleLabel(user, employee)} · {profile.label}</small>
          </span>
          <Icon name="chevronRight" size={18} className="flex-none text-text-muted" />
        </Link>
      ) : null}
      {SECTIONS.map((section) => (
        <Group key={section.key ?? 'home'} title={section.label} rows={navItems.filter((item) => item.group === section.key).map(toRow)} />
      ))}
      <Group title="บัญชีของฉัน" rows={own} />
      <Button variant="secondary" className="w-full text-lg text-danger mobile:min-h-12" onClick={onLogout}>
        <Icon name="logout" size={18} />
        ออกจากระบบ
      </Button>
      <p className="m-0 text-center text-2xs text-text-muted">v{APP_VERSION}</p>
    </div>
  );
}
