import { PRODUCT_MARK, PRODUCT_NAME, PRODUCT_PORTAL_LABEL } from '../../app/product.js';
import { Icon } from '../../components/common/Icon.jsx';
import { PhoneCallout } from '../../components/common/phone.jsx';
import { SafeForm } from '../../components/common/SafeForm.jsx';
import { PHONE_BACK } from '../../components/layout/PhoneShell.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { cn } from '../../utils/cn.js';

// The signed-out pages (login, forgot and reset password). Wider than a phone they are the centred card on the
// tinted page; on a phone (boards M80 to M82) they are a full-bleed light page: M80 opens on the product name, M81
// and M82 on a top bar (back link and title). There is no app shell around them, so the bar is drawn here.

const DESKTOP_PAD = 'pt-7 px-[34px] pb-[34px]';

/** `bar` = { title, back?: { label, onClick } }: the phone's top bar. Without it the phone shows the product name. */
export function AuthFrame({ bar, children }) {
  const isMobile = useIsMobile();
  if (isMobile) {
    return (
      <main className="flex min-h-[100dvh] flex-col bg-surface">
        {bar ? (
          <header className="flex min-h-13 flex-none items-center gap-1 border-0 border-b border-solid border-border bg-surface px-2 py-1">
            {bar.back ? (
              <button type="button" className={PHONE_BACK} onClick={bar.back.onClick}>
                <Icon name="chevronLeft" size={22} />
                {bar.back.label}
              </button>
            ) : <span className="w-11 flex-none" />}
            <h1 className="m-0 min-w-0 flex-1 truncate text-center text-phone-title font-bold">{bar.title}</h1>
            <span className="w-11 flex-none" />
          </header>
        ) : null}
        <div className={cn('flex flex-1 flex-col gap-5 px-5 pb-6', bar ? 'pt-5' : 'pt-14')}>
          {bar ? null : (
            <div className="grid gap-1">
              <p className="m-0 text-3xl font-bold tracking-wide text-primary">{PRODUCT_NAME}</p>
              <p className="m-0 text-md text-text-muted">{PRODUCT_PORTAL_LABEL}</p>
            </div>
          )}
          {children}
        </div>
      </main>
    );
  }
  return (
    <main className="min-h-[100dvh] grid place-items-center p-7 bg-bg-alt">
      <section className="w-[min(440px,100%)] flex flex-col bg-surface border border-border-strong rounded-md overflow-hidden shadow-lg">
        <div className="bg-surface-muted pt-7 px-[34px] pb-6 flex gap-3 items-start border-b border-border">
          <span className="brand-mark">
            <i />
            <i />
            <i />
            <i />
          </span>
          <span>
            <strong className="block text-[length:var(--text-xl)] leading-none">{PRODUCT_MARK}</strong>
            <small className="text-text-muted text-[length:var(--text-xs)]">{PRODUCT_PORTAL_LABEL}</small>
          </span>
        </div>
        {children}
      </section>
    </main>
  );
}

/** The padded body: a form when `onSubmit` is given, else a plain block. */
export function AuthBody({ onSubmit, children }) {
  const isMobile = useIsMobile();
  const cls = isMobile ? 'flex flex-col gap-4' : `${DESKTOP_PAD} flex flex-col gap-[18px]`;
  return onSubmit ? <SafeForm className={cls} onSubmit={onSubmit}>{children}</SafeForm> : <div className={cls}>{children}</div>;
}

/** Page title and its line. `inBar` = the phone's top bar already says the title, so only the line shows there. */
export function AuthTitle({ title, subtitle, inBar = false }) {
  const isMobile = useIsMobile();
  if (isMobile && inBar && !subtitle) return null;
  return (
    <div>
      {isMobile && inBar ? null : <h1 className="m-0 text-[length:var(--text-2xl)] leading-[1.2] [overflow-wrap:anywhere] text-balance mobile:text-3xl mobile:font-bold">{title}</h1>}
      {subtitle ? (
        <p className={cn('mr-0 mb-0 ml-0 max-w-[72ch] [overflow-wrap:anywhere]', isMobile && inBar ? 'mt-0 text-lg text-text' : 'mt-1 text-text-muted mobile:text-lg')}>{subtitle}</p>
      ) : null}
    </div>
  );
}

/** A result message. On a phone it is the board's callout with the bold title first; wider it is the plain box. */
export function AuthNotice({ tone, title, children, testId }) {
  const isMobile = useIsMobile();
  const icon = tone === 'danger' ? 'triangleAlert' : 'check';
  if (isMobile) {
    const body = (
      <>
        {title ? <><b>{title}</b><br /></> : null}
        <span data-testid={testId}>{children}</span>
      </>
    );
    return tone === 'danger'
      ? <PhoneCallout tone="warn" icon={icon} className="border-danger bg-danger-bg"><span role="alert">{body}</span></PhoneCallout>
      : <PhoneCallout tone="ok" icon={icon}><span role="status">{body}</span></PhoneCallout>;
  }
  return (
    <div className={cn('flex items-start gap-2.5 py-3 px-3.5 rounded-md text-[length:var(--text-sm)]', tone === 'danger' ? 'bg-danger-bg text-danger-dark' : 'bg-success-bg text-success-dark')}>
      <Icon name={icon} className="mt-0.5 shrink-0" />
      <p className="m-0" data-testid={testId}>{children}</p>
    </div>
  );
}
