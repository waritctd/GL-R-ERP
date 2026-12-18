import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { canAccessPath, hasPermission, isOversightReader } from '../../app/permissions.js';
import { PRODUCT_NAME } from '../../app/product.js';
import { cn } from '../../utils/cn.js';
import { Button } from '../common/Button.jsx';
import { ErrorBoundary } from '../common/ErrorBoundary.jsx';
import { Icon } from '../common/Icon.jsx';
import { NotificationBell } from '../common/NotificationBell.jsx';
import { isItemActive, SECTIONS } from './Launcher.jsx';
import { UserMenu, useMenuKeys } from './UserMenu.jsx';
import { arrangeTopBar } from './topBarPlacement.js';

const TicketCreateModal = lazy(() => import('../../features/tickets/TicketCreateModal.jsx')
  .then((module) => ({ default: module.TicketCreateModal })));

const TAB = 'flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap border-0 border-b-2 border-solid border-transparent bg-transparent px-3 text-md font-semibold text-text-secondary no-underline';
const PANEL = 'absolute z-[49] rounded-md border border-solid border-border bg-surface p-3 shadow-menu';
export const MENU_LINK = 'flex min-h-[38px] w-full items-center gap-2.5 whitespace-nowrap rounded-md border-0 bg-transparent px-2.5 text-left text-md font-semibold text-text-secondary no-underline hover:bg-surface-hover';
export const MENU_HEADING = 'px-2.5 pb-1 pt-1.5 text-2xs font-bold tracking-[0.04em] text-text-muted';

function Badge({ count }) {
  return count ? <span className="min-w-5 rounded-full bg-danger-bg px-1.5 text-center text-2xs font-bold text-danger-dark">{count}</span> : null;
}

// How many trailing direct links no longer fit; 0 from 1280px up for every role.
function useOverflowCount(navRef, signature) {
  const [state, setState] = useState({ key: '', count: 0 });
  const [width, setWidth] = useState(0);
  // Web fonts change link widths after the first layout.
  const [fontsLoaded, setFontsLoaded] = useState(false);
  const key = `${signature}|${width}|${fontsLoaded}`;
  const count = state.key === key ? state.count : 0;

  useEffect(() => {
    document.fonts?.ready.then(() => setFontsLoaded(true));
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => setWidth(navRef.current?.clientWidth ?? 0));
    observer.observe(navRef.current);
    return () => observer.disconnect();
  }, [navRef]);

  useLayoutEffect(() => {
    const nav = navRef.current;
    const children = Array.from(nav.children);
    const needed = children.reduce((sum, child) => sum + child.offsetWidth, 0) + 2 * Math.max(children.length - 1, 0);
    // A zero width means not laid out yet, not "nothing fits".
    if (nav.clientWidth && needed > nav.clientWidth && count < children.length) setState({ key, count: count + 1 });
  }, [navRef, key, count]);

  return count;
}

function MoreMenu({ groups, pathname, open, onOpenChange }) {
  const ref = useRef(null);
  const triggerRef = useRef(null);
  const close = () => onOpenChange(false);
  useMenuKeys(ref, open, () => { close(); triggerRef.current?.focus(); }, close, { selector: 'a' });

  // The panel hangs from its trigger and is pulled left when it would leave the viewport.
  const keepOnScreen = (node) => {
    if (!node) return;
    node.style.left = '0px';
    const over = node.getBoundingClientRect().right - (document.documentElement.clientWidth - 8);
    if (over > 0) node.style.left = `${-over}px`;
  };

  return (
    <div ref={ref} className="relative flex shrink-0">
      <button
        ref={triggerRef}
        type="button"
        className={cn(TAB, open && 'text-text')}
        aria-expanded={open}
        aria-controls={open ? 'more-menu' : undefined}
        onClick={() => onOpenChange(!open)}
      >
        เพิ่มเติม
        <Icon name="chevronDown" size={16} />
      </button>
      {open ? (
        <div id="more-menu" ref={keepOnScreen} className={cn(PANEL, 'top-full flex max-h-[calc(100dvh-80px)] w-max max-w-[calc(100vw-16px)] flex-wrap items-start gap-x-5 gap-y-2 overflow-y-auto')}>
          {groups.map((group) => (
            <section key={group.label} aria-label={group.label} className="grid w-[230px] content-start gap-0.5">
              <span className={MENU_HEADING}>{group.label}</span>
              {group.items.map((item) => {
                const active = isItemActive(item, pathname);
                return (
                  <Link key={item.id} to={item.path} onClick={close} aria-current={active ? 'page' : undefined} className={cn(MENU_LINK, active && 'bg-primary-bg font-bold text-primary')}>
                    <Icon name={item.deskIcon} size={16} />
                    <span className="min-w-0 truncate">{item.label}</span>
                    <span className="ml-auto"><Badge count={item.badge} /></span>
                  </Link>
                );
              })}
            </section>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** Finder over the user's own menu items, plus the deals the server lets them list (code, title, customer or a document number). */
function MenuSearch({ items, user, open, onOpenChange }) {
  const [query, setQuery] = useState('');
  const [typed, setTyped] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef(null);
  const navigate = useNavigate();
  const menuMatches = items.filter((item) => item.label.toLowerCase().includes(query.trim().toLowerCase()));
  const canFindDeals = (hasPermission(user?.role, 'canViewWholeDeal') || isOversightReader(user)) && canAccessPath('/tickets/1', user);
  const term = query.trim();

  useEffect(() => {
    const timer = setTimeout(() => setTyped(term), 250);
    return () => clearTimeout(timer);
  }, [term]);

  const searching = open && canFindDeals && term.length >= 2 && typed === term;
  const deals = useQuery({
    queryKey: queryKeys.ticketSearch(typed),
    queryFn: () => api.tickets.list({ q: typed, size: 6 }),
    enabled: searching,
  });
  const dealMatches = searching ? (deals.data?.tickets ?? []).slice(0, 6).map((t) => ({
    id: `deal-${t.id}`, path: `/tickets/${t.id}`, label: [t.code, t.title].filter(Boolean).join(' · '), sub: t.customerName && t.customerName !== t.title ? t.customerName : null,
  })) : [];
  const matches = [...menuMatches, ...dealMatches];
  const waiting = canFindDeals && term.length >= 2 && (typed !== term || deals.isFetching);
  const failed = searching && deals.isError;

  useEffect(() => {
    const onKeyDown = (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.code !== 'KeyK') return;
      if (document.querySelector('[aria-modal="true"]')) return;
      event.preventDefault();
      inputRef.current?.focus();
      onOpenChange(true);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onOpenChange]);

  const leave = () => {
    onOpenChange(false);
    setQuery('');
    setActive(0);
  };
  const go = (item) => {
    leave();
    inputRef.current?.blur();
    navigate(item.path);
  };

  return (
    <div className="relative flex-none">
      <div className="flex min-h-9 w-[260px] items-center gap-2 rounded-md border border-solid border-border-input bg-surface-subtle px-3 text-sm text-text-muted focus-within:shadow-[var(--shadow-focus-ring)]">
        <Icon name="search" size={16} className="flex-none" />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-label="ค้นหาเมนู งาน หรือเลขที่เอกสาร"
          aria-expanded={open}
          aria-controls={open ? 'menu-search-results' : undefined}
          aria-activedescendant={open && matches[active] ? `menu-search-${matches[active].id}` : undefined}
          autoComplete="off"
          placeholder="ค้นหาเมนู งาน เลขที่เอกสาร"
          className="h-auto min-w-0 flex-1 rounded-none border-0 bg-transparent p-0 text-sm shadow-none focus:shadow-none"
          value={query}
          onFocus={() => onOpenChange(true)}
          onClick={() => onOpenChange(true)}
          onBlur={leave}
          onChange={(event) => { setQuery(event.target.value); setActive(0); onOpenChange(true); }}
          onKeyDown={(event) => {
            if (event.key === 'Escape') { leave(); inputRef.current.blur(); }
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              const step = event.key === 'ArrowDown' ? 1 : -1;
              if (matches.length) setActive((i) => (i + step + matches.length) % matches.length);
            }
            if (event.key === 'Enter' && matches[active]) { event.preventDefault(); go(matches[active]); }
          }}
        />
        <kbd className="flex-none whitespace-nowrap rounded-[4px] border border-solid border-border bg-surface px-1.5 py-px font-sans text-2xs">Ctrl K</kbd>
      </div>
      {open ? (
        <ul id="menu-search-results" role="listbox" aria-label="ผลการค้นหา" className={cn(PANEL, 'right-0 top-[calc(100%+8px)] m-0 grid max-h-[60dvh] w-[320px] list-none gap-0.5 overflow-y-auto p-2')}>
          {waiting ? <li role="presentation" className="px-2.5 py-2 text-sm text-text-muted">กำลังค้นหา…</li> : null}
          {failed ? <li role="presentation" className="px-2.5 py-2 text-sm text-text-muted">ค้นหางานไม่สำเร็จ</li> : null}
          {!waiting && !failed && matches.length === 0 ? <li role="presentation" className="px-2.5 py-2 text-sm text-text-muted">ไม่พบเมนูหรืองานที่ตรงกับคำค้น</li> : null}
          {matches.map((item, index) => (
            <li key={item.id} role="presentation">
              {index === menuMatches.length && menuMatches.length ? <div className={MENU_HEADING}>งาน</div> : null}
              {index === 0 && !menuMatches.length ? <div className={MENU_HEADING}>งาน</div> : null}
              <button
                type="button"
                role="option"
                id={`menu-search-${item.id}`}
                tabIndex={-1}
                aria-selected={index === active}
                className={cn(MENU_LINK, 'cursor-pointer', index === active && 'bg-surface-subtle')}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActive(index)}
                onClick={() => go(item)}
              >
                {item.deskIcon ? <Icon name={item.deskIcon} size={16} /> : null}
                {item.sub ? (
                  <span className="grid min-w-0 text-left">
                    <span className="truncate">{item.label}</span>
                    <span className="truncate text-xs font-normal text-text-muted">{item.sub}</span>
                  </span>
                ) : <span className="min-w-0 truncate">{item.label}</span>}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** Rendered beside the header, not inside it: Modal is not portalled and would inherit the bar's text styles. */
function NewJobModal({ user, showToast, onClose }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const createMutation = useMutation({
    mutationFn: (payload) => api.tickets.create(payload),
    onSuccess: (response) => {
      onClose();
      showToast?.('success', 'สร้างงานเรียบร้อย');
      queryClient.invalidateQueries({ queryKey: ['tickets'] });
      const id = response?.ticket?.summary?.id;
      if (id != null) navigate(`/tickets/${id}`);
    },
  });
  return (
    <ErrorBoundary>
      <Suspense fallback={null}>
        {/* The modal reports a failed create itself, from the rejected promise. */}
        <TicketCreateModal user={user} onClose={onClose} onSubmit={(payload) => createMutation.mutateAsync(payload)} />
      </Suspense>
    </ErrorBoundary>
  );
}

export function DesktopTopBar({
  items, profile, canCreateJob, user, employee, popover, setPopover, showToast, onLogout, onViewAs,
}) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const navRef = useRef(null);
  const [creating, setCreating] = useState(false);
  const arranged = arrangeTopBar(items, profile, SECTIONS);
  const hidden = useOverflowCount(navRef, pathname + arranged.bar.map((item) => `${item.label}:${item.badge ?? 0}`).join());
  const bar = arranged.bar.slice(0, arranged.bar.length - Math.min(hidden, arranged.bar.length));
  const groups = arranged.withOverflow(arranged.bar.slice(bar.length));
  const toggle = (name) => (open) => setPopover((current) => (open ? name : current === name ? null : current));
  const searchItems = [
    ...arranged.all,
    { id: 'whatsNew', path: '/whats-new', label: 'มีอะไรใหม่', deskIcon: 'sparkles' },
  ];

  return (
    <>
      <header className="topbar flex h-14 max-w-full flex-none items-stretch gap-3.5 border-0 border-b border-solid border-border bg-surface px-8 text-md leading-[1.4]">
        <Link to="/" className="flex flex-none items-center gap-2.5 font-extrabold text-text no-underline">
          <img data-testid="brand-mark" src="/glr-mark.png" alt="" width="237" height="127" className="h-[26px] w-auto flex-none" />
          <span translate="no" className="whitespace-nowrap">{PRODUCT_NAME}</span>
        </Link>
        <nav ref={navRef} aria-label="เมนูหลัก" className="ml-3 flex min-w-0 flex-1 items-stretch gap-0.5">
          {bar.map((item) => {
            const active = isItemActive(item, pathname);
            return (
              <Link key={item.id} to={item.path} aria-current={active ? 'page' : undefined} className={cn(TAB, active && 'border-primary font-bold text-primary')}>
                {item.label}
                <Badge count={item.badge} />
              </Link>
            );
          })}
          {groups.length ? <MoreMenu groups={groups} pathname={pathname} open={popover === 'more'} onOpenChange={toggle('more')} /> : null}
        </nav>
        <div className="flex flex-none items-center gap-3.5">
          {canCreateJob ? (
            <Button type="button" className="flex-none text-sm" onClick={() => setCreating(true)}>
              <Icon name="plus" size={16} />
              งานใหม่
            </Button>
          ) : null}
          <MenuSearch items={searchItems} user={user} open={popover === 'search'} onOpenChange={toggle('search')} />
          <NotificationBell compact open={popover === 'notifications'} onOpenChange={toggle('notifications')} onNavigate={(link) => navigate(link)} />
          <UserMenu
            desktop
            items={arranged.mine}
            open={popover === 'user'}
            onOpenChange={toggle('user')}
            user={user}
            employee={employee}
            onNavigate={(link) => navigate(link)}
            onLogout={onLogout}
            onViewAs={onViewAs}
          />
        </div>
      </header>
      {creating ? <NewJobModal user={user} showToast={showToast} onClose={() => setCreating(false)} /> : null}
    </>
  );
}
