/**
 * Phone shell (≤720px, the `mobile` band). AppShell draws a top bar, the page, an action-bar slot and the
 * bottom tab bar; dialogs become bottom sheets inside the shared Modal. Desktop and tablet never render any of it.
 *
 * API for page builders (all render nothing off the phone unless noted):
 *   <PhoneHeader title back={{ to, label }} action />  replaces the default top bar. `back.to` omitted = history
 *       back. `action` is one 44px control (Button variant="icon"). `title` omitted = empty centre.
 *   <PhoneHeader hidden />  no top bar, for pages that open with <PhoneLargeTitle> (M92, M31).
 *   <PhoneLargeTitle title subtitle />  the large page title block; on wider screens a plain h1 + p.
 *   <PhoneBell />  the home boards' header action.
 *   <PhoneActionBar>buttons</PhoneActionBar>  sticky bar above the tabs (M22, M24, M84); children stretch full
 *       width, the filled one first. Off the phone the children render in place, wrapped in `className`.
 * Without a PhoneHeader a page gets the default bar: its tab's name, or ‹ เมนู / ‹ parent (phoneTabs.js).
 */
import { createContext, useContext, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import { cn } from '../../utils/cn.js';
import { Icon } from '../common/Icon.jsx';

export const PhoneShellContext = createContext(null);
export const usePhoneShell = () => useContext(PhoneShellContext);

const FOCUS = 'focus-visible:outline-none focus-visible:shadow-[var(--shadow-focus-ring)]';
export const PHONE_BACK = cn('flex min-h-11 flex-none items-center rounded-md border-0 bg-transparent pr-2 pl-0.5 text-lg font-semibold text-primary no-underline cursor-pointer', FOCUS);
const SPACER = 'w-11 flex-none';
// Full bleed inside `.content-scroll`, whose gutters are these custom properties (AppShell).
const BLEED = 'mobile:-mt-[var(--deal-scroll-pad-y)] mobile:-mr-[var(--deal-scroll-pad-x)] mobile:-ml-[var(--deal-scroll-pad-left)]';

function BackLink({ back }) {
  const navigate = useNavigate();
  const body = <><Icon name="chevronLeft" size={22} />{back.label}</>;
  if (back.to) return <Link to={back.to} className={PHONE_BACK}>{body}</Link>;
  // No parent to name: step back in the app's own history, or home when the page was opened directly.
  const goBack = () => (window.history.state?.idx > 0 ? navigate(-1) : navigate('/'));
  return <button type="button" className={PHONE_BACK} onClick={goBack}>{body}</button>;
}

export function PhoneBar({ title, back, action }) {
  return (
    <header className="flex min-h-13 flex-none items-center gap-1 border-b border-border bg-surface px-2 py-1" data-testid="phone-bar">
      {back ? <BackLink back={back} /> : <span className={SPACER} />}
      <h1 className="m-0 min-w-0 flex-1 truncate text-center text-phone-title font-bold">{title}</h1>
      {action ?? <span className={SPACER} />}
    </header>
  );
}

export function PhoneHeader({ hidden = false, ...bar }) {
  const shell = usePhoneShell();
  const claim = shell?.claimHeader;
  useLayoutEffect(() => claim?.(), [claim]);
  if (!shell?.headerSlot || hidden) return null;
  return createPortal(<PhoneBar {...bar} />, shell.headerSlot);
}

/** The header's bell (home boards): opens the notifications page, with the unread count. */
export function PhoneBell() {
  const unread = usePhoneShell()?.unread ?? 0;
  return (
    <Link to="/notifications" aria-label={unread > 0 ? `แจ้งเตือน ${unread} รายการใหม่` : 'แจ้งเตือน'} className={cn('relative grid size-11 flex-none place-items-center rounded-md text-text', FOCUS)}>
      <Icon name="bell" size={22} />
      {unread > 0 ? <span aria-hidden="true" className="absolute top-0.5 right-0 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-danger px-1 text-xs font-bold text-surface">{unread > 9 ? '9+' : unread}</span> : null}
    </Link>
  );
}

export function PhoneActionBar({ children, className, ...rest }) {
  const shell = usePhoneShell();
  if (!shell?.actionSlot) return <div className={className} {...rest}>{children}</div>;
  return createPortal(
    <div className="flex flex-col gap-1.5 border-t border-border bg-surface px-4 pt-2.5 pb-3 [&>*]:w-full" {...rest}>{children}</div>,
    shell.actionSlot,
  );
}

export function PhoneLargeTitle({ title, subtitle }) {
  return (
    <header className={cn('mb-4 grid mobile:mb-0 mobile:bg-surface mobile:px-4 mobile:pt-3 mobile:pb-1', BLEED)}>
      <h1 className="m-0 text-3xl font-bold leading-[1.2]">{title}</h1>
      {subtitle ? <p className="m-0 text-md text-text-muted">{subtitle}</p> : null}
    </header>
  );
}

export function PhoneTabBar({ tabs, activeId, unread }) {
  // Without a แจ้งเตือน tab (hr, ceo, sales manager) the count rides on เมนู, where the notifications page is listed.
  const countOn = tabs.some((tab) => tab.id === 'notifications') ? 'notifications' : 'menu';
  return (
    <nav aria-label="เมนูหลัก" className="flex flex-none border-t border-border bg-surface pb-[max(calc(var(--spacing)*4.5),env(safe-area-inset-bottom))]">
      {tabs.map((tab) => {
        const on = tab.id === activeId;
        const badge = tab.id === countOn && unread > 0 ? (unread > 9 ? '9+' : String(unread)) : null;
        return (
          <Link
            key={tab.id}
            to={tab.path}
            aria-current={on ? 'page' : undefined}
            aria-label={badge ? `${tab.label} ${unread} รายการใหม่` : undefined}
            className={cn(
              'relative flex min-h-13 flex-1 flex-col items-center justify-center gap-0.5 text-xs font-semibold no-underline',
              on ? 'text-primary' : 'text-text-muted',
              FOCUS,
            )}
          >
            <Icon name={tab.icon} size={22} />
            {tab.label}
            {badge ? (
              <span aria-hidden="true" className="absolute top-1 left-[54%] grid h-4.5 min-w-4.5 place-items-center rounded-full bg-danger px-1 text-xs font-bold text-surface">{badge}</span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}
