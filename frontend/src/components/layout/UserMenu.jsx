import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { APP_VERSION } from '../../app/version.js';
import { cn } from '../../utils/cn.js';
import { initialsFromName } from '../../utils/format.js';
import { Avatar } from '../common/Avatar.jsx';
import { Button } from '../common/Button.jsx';
import { Icon } from '../common/Icon.jsx';
import { isItemActive } from './Launcher.jsx';
import { releaseLink, unreadReleaseNotices, useNotifications } from '../../features/whatsNew/releaseNoticeHooks.js';
import { releaseToShow } from '../../features/whatsNew/WhatsNewBubble.jsx';

/** Open-menu behaviour shared by the topbar menus: focus the first item, arrows move, Escape and an outside
 * click close, and so does focus leaving the menu. */
export function useMenuKeys(ref, open, onEscape, onDismiss, { selector = '[role="menuitem"]', closeOnBlur = true } = {}) {
  const latest = useRef({});
  useEffect(() => { latest.current = { onEscape, onDismiss }; });

  useEffect(() => {
    if (!open) return undefined;
    const root = ref.current;
    const items = () => Array.from(root.querySelectorAll(selector));
    items()[0]?.focus();
    const onPointer = (event) => { if (!root.contains(event.target)) latest.current.onDismiss(); };
    const onFocusOut = (event) => { if (closeOnBlur && event.relatedTarget && !root.contains(event.relatedTarget)) latest.current.onDismiss(); };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        latest.current.onEscape();
        return;
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      const list = items();
      if (list.length === 0) return;
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      list[(list.indexOf(document.activeElement) + step + list.length) % list.length].focus();
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKeyDown);
    root.addEventListener('focusout', onFocusOut);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKeyDown);
      root.removeEventListener('focusout', onFocusOut);
    };
  }, [open, ref, selector, closeOnBlur]);
}

const DESK_ITEM = 'flex min-h-[38px] w-full cursor-pointer items-center gap-2.5 rounded-md border-0 bg-transparent px-2.5 text-left text-md font-semibold text-text-secondary no-underline hover:bg-surface-hover';

/** Structure mirrors NotificationBell (open state, outside-click close, popover anchored in the topbar) so the
 * two header popovers behave identically. The topbar sits outside `.content-scroll`, so absolute positioning
 * is not clipped. */
export function UserMenu({
  user,
  employee,
  canViewProfile,
  onNavigate,
  onLogout,
  onViewAs,
  open: controlledOpen,
  onOpenChange,
  desktop = false,
  items = [],
}) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const ref = useRef(null);
  const triggerRef = useRef(null);
  const { pathname } = useLocation();
  // Desktop has no มีอะไรใหม่ pill: the avatar carries its unread dot and the item opens the unread release,
  // which marks that bell row read, as the pill does on the phone.
  const unreadReleases = unreadReleaseNotices(useNotifications());
  const releaseTarget = unreadReleases.length ? releaseToShow(unreadReleases) : null;
  const menuId = 'user-menu-panel';
  const open = controlledOpen ?? uncontrolledOpen;

  const setOpen = useCallback((nextOpen) => {
    const resolvedOpen = typeof nextOpen === 'function' ? nextOpen(open) : nextOpen;
    if (controlledOpen === undefined) setUncontrolledOpen(resolvedOpen);
    onOpenChange?.(resolvedOpen);
  }, [controlledOpen, onOpenChange, open]);

  const closeAndRestore = useCallback(() => {
    setOpen(false);
    triggerRef.current?.focus();
  }, [setOpen]);

  useMenuKeys(ref, open, closeAndRestore, () => setOpen(false), { closeOnBlur: desktop });

  function select(action) {
    setOpen(false);
    action();
  }

  const itemClass = 'w-full flex items-center gap-3 py-0 px-4 min-h-11 border-0 bg-transparent'
    + ' cursor-pointer text-left !text-sm !text-text transition-[background] duration-100'
    + ' hover:bg-surface-hover focus-visible:outline-none focus-visible:bg-surface-hover';

  if (desktop) {
    const desktopButton = (label, action) => (
      <button type="button" role="menuitem" className={DESK_ITEM} onClick={() => select(action)}>{label}</button>
    );
    return (
      <div ref={ref} className="relative flex-none">
        <Button
          ref={triggerRef}
          type="button"
          variant="secondary"
          className="relative text-sm"
          onClick={() => setOpen(!open)}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          aria-label={releaseTarget ? 'เมนูผู้ใช้ (มีอัปเดตที่ยังไม่ได้อ่าน)' : 'เมนูผู้ใช้'}
          title={`${employee?.nameTh || user.name} · ${user.email}`}
        >
          <span>{employee?.initials || initialsFromName(user.name || employee?.nameTh)}</span>
          <Icon name="chevronDown" size={16} />
          {releaseTarget ? (
            <span data-testid="whats-new-unread-dot" aria-hidden="true" className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full bg-danger ring-2 ring-surface" />
          ) : null}
        </Button>
        {open ? (
          <div id={menuId} role="menu" aria-label="เมนูผู้ใช้" className="absolute right-0 top-[calc(100%+8px)] z-[200] w-[230px] rounded-md border border-solid border-border bg-surface p-3 leading-[1.4] shadow-menu">
            {items.length ? (
              <div className="mb-1.5 grid gap-0.5 border-0 border-b border-solid border-border-subtle pb-1.5">
                <span className="px-2.5 pb-1 pt-1.5 text-2xs font-bold tracking-[0.04em] text-text-muted">ของฉัน</span>
                {items.map((item) => {
                  const active = isItemActive(item, pathname);
                  return (
                    <Link key={item.id} to={item.path} role="menuitem" aria-current={active ? 'page' : undefined} className={cn(DESK_ITEM, active && 'bg-primary-bg font-bold text-primary')} onClick={() => setOpen(false)}>
                      <Icon name={item.deskIcon} size={16} />
                      {item.label}
                    </Link>
                  );
                })}
              </div>
            ) : null}
            <div className="grid gap-0.5">
              {desktopButton(releaseTarget ? 'มีอะไรใหม่ (ยังไม่ได้อ่าน)' : 'มีอะไรใหม่', () => onNavigate(releaseTarget ? releaseLink(releaseTarget.id) : '/whats-new'))}
              {onViewAs ? desktopButton('ดูในมุมมองพนักงาน', onViewAs) : null}
              {desktopButton('ออกจากระบบ', onLogout)}
            </div>
            <p className="m-0 mt-1.5 border-0 border-t border-solid border-border-subtle px-2.5 pt-2 text-2xs text-text-muted">v{APP_VERSION}</p>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div ref={ref} className="relative">
      <button
        ref={triggerRef}
        type="button"
        className="flex items-center justify-center min-w-11 min-h-11 border-0 bg-transparent cursor-pointer p-0 rounded-md focus-visible:outline-none focus-visible:shadow-[var(--shadow-focus-ring)]"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label="เมนูผู้ใช้"
      >
        <Avatar employee={employee} name={user.name} size="sm" />
      </button>

      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label="เมนูผู้ใช้"
          className="absolute top-[calc(100%+12px)] right-0 z-[200] w-[min(240px,calc(100vw-32px))] max-w-[calc(100vw-32px)] overflow-hidden rounded-md border border-border-subtle bg-surface shadow-[0_8px_24px_rgba(0,0,0,0.12)] mobile:fixed mobile:top-[74px] mobile:right-4 mobile:left-4 mobile:w-auto mobile:max-w-none"
        >
          <div className="py-3 px-4 border-b border-border">
            <strong className="block !text-sm !text-text truncate">{employee?.nameTh || user.name}</strong>
            <span className="block !text-xs !text-text-muted truncate">{user.email}</span>
          </div>

          {canViewProfile && (
            <button
              type="button"
              role="menuitem"
              className={itemClass}
              onClick={() => select(() => onNavigate('/profile'))}
            >
              <Icon name="badge" size={17} />
              ข้อมูลของฉัน
            </button>
          )}

          {user.employeeId ? (
            <button
              type="button"
              role="menuitem"
              className={itemClass}
              onClick={() => select(() => onNavigate('/tax-allowance'))}
            >
              <Icon name="calculator" size={17} />
              ค่าลดหย่อนภาษี
            </button>
          ) : null}

          <button
            type="button"
            role="menuitem"
            className={itemClass}
            onClick={() => select(() => onNavigate('/whats-new'))}
          >
            <Icon name="sparkles" size={17} />
            มีอะไรใหม่
          </button>

          <div className="border-t border-border" />

          {onViewAs && (
            <button
              type="button"
              role="menuitem"
              className={itemClass}
              onClick={() => select(onViewAs)}
            >
              <Icon name="users" size={17} />
              ดูในมุมมองพนักงาน
            </button>
          )}

          <button
            type="button"
            role="menuitem"
            className={itemClass}
            onClick={() => select(onLogout)}
          >
            <Icon name="logout" size={17} />
            ออกจากระบบ
          </button>
        </div>
      )}
    </div>
  );
}
