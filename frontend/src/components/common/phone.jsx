import { Link } from 'react-router-dom';
import { cn } from '../../utils/cn.js';
import { Icon } from './Icon.jsx';

// Phone (≤720px) building blocks of the phone boards (m.css: .sec .card .row .pill .callout .chip .btn). Render
// them only behind useIsMobile(); desktop and tablet keep their own layouts.

/** Board `.btn`: 48pt tall, full width. Add to a Button / Link next to its variant. */
export const PHONE_BTN = 'min-h-12 w-full';

export function PhoneStack({ children, className }) {
  return <div className={cn('grid min-w-0 gap-4', className)}>{children}</div>;
}

/** `.sec`: small bold heading (with an optional muted right-hand note) over its content. */
export function PhoneSection({ title, meta, children, className }) {
  return (
    <section className={cn('grid min-w-0 gap-2', className)}>
      {title ? (
        <h2 className="m-0 flex items-baseline justify-between gap-3 px-1 text-sm font-bold text-text-secondary">
          <span className="flex-none">{title}</span>
          {meta ? <span className="min-w-0 text-right font-normal text-text-muted">{meta}</span> : null}
        </h2>
      ) : null}
      {children}
    </section>
  );
}

export function PhoneCard({ children, className, ...rest }) {
  return <div className={cn('overflow-hidden rounded-md border border-solid border-border bg-surface', className)} {...rest}>{children}</div>;
}

/** `.pad`: padded card body. */
export const PHONE_PAD = 'grid gap-2.5 px-4 py-3.5';

const PILLS = {
  neutral: 'bg-surface-subtle text-text-secondary',
  info: 'bg-info-bg text-info',
  ok: 'bg-success-bg text-success-dark',
  warn: 'bg-warning-bg text-warning-dark',
  bad: 'bg-danger-bg text-danger-dark',
};

/** `.pill`: a word plus a tint, never the tint alone. */
export function PhonePill({ tone = 'neutral', children }) {
  return <span className={cn('inline-flex min-h-6 flex-none items-center gap-1 whitespace-nowrap rounded-pill px-2.5 py-0.5 text-sm font-bold', PILLS[tone])}>{children}</span>;
}

/** Maps the app's status tones (warning / info / success / danger) to a phone pill tone. */
export const PILL_TONE = { warning: 'warn', info: 'info', success: 'ok', danger: 'bad', neutral: 'neutral', default: 'neutral' };

const ROW = 'flex min-h-14 items-center gap-3 border-0 border-t border-solid border-border-subtle px-4 py-2.5 text-left text-text no-underline first:border-t-0';

/** `.row`: title line, small muted lines under it, and a pill / value / chevron on the right. `to` makes it a link,
 * `onClick` a button; otherwise a plain row. */
export function PhoneRow({ to, onClick, title, lines = [], trailing, chevron = false, className, align = 'center', icon, ...rest }) {
  const body = (
    <>
      {icon ? <Icon name={icon} size={22} className="flex-none text-icon-muted" /> : null}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <b className="text-lg font-bold">{title}</b>
        {lines.filter(Boolean).map((line, index) => <small key={index} className="text-sm text-text-muted">{line}</small>)}
      </span>
      {trailing}
      {chevron || to ? <Icon name="chevronRight" size={18} className="flex-none text-text-muted" /> : null}
    </>
  );
  const cls = cn(ROW, align === 'start' && 'items-start', className);
  if (to) return <Link to={to} className={cls} {...rest}>{body}</Link>;
  if (onClick) return <button type="button" onClick={onClick} className={cn(cls, 'w-full cursor-pointer border-x-0 border-b-0 bg-transparent font-[inherit]')} {...rest}>{body}</button>;
  return <div className={cls} {...rest}>{body}</div>;
}

/** The tinted icon square of a file / document row (M19). */
export function PhoneFileIcon({ name = 'fileText', tone = 'neutral' }) {
  const tint = { doc: 'bg-primary-bg text-primary', ok: 'bg-success-bg text-success-dark', neutral: 'bg-surface-subtle text-icon-muted' }[tone];
  return <span aria-hidden="true" className={cn('grid size-9 flex-none place-items-center rounded-md', tint)}><Icon name={name} size={18} /></span>;
}

/** `.kv`: label left, value right. */
export function PhoneKv({ label, children }) {
  return (
    <div className="flex justify-between gap-3 text-phone-md">
      <span className="text-text-muted">{label}</span>
      <b className="text-right tabular-nums">{children}</b>
    </div>
  );
}

const CALLOUTS = {
  info: 'border-info-border bg-info-bg',
  warn: 'border-warning-border bg-warning-bg-soft',
  ok: 'border-success-border bg-success-bg',
};

/** `.callout`: icon and a message, tinted. */
export function PhoneCallout({ tone = 'info', icon, children, className }) {
  return (
    <div className={cn('flex gap-2.5 rounded-md border border-solid px-3.5 py-3 text-phone-md text-text', CALLOUTS[tone], className)}>
      {icon ? <Icon name={icon} size={18} className="mt-0.5 flex-none" /> : null}
      <span className="min-w-0 flex-1">{children}</span>
    </div>
  );
}

/** `.opt` look for an existing radio/toggle button that keeps its own roles and handlers: add the class, then the mark. */
export const PHONE_RADIO_ROW = 'flex min-h-14 w-full items-center gap-3 border-[1.5px] border-solid px-3.5 text-left text-lg';

export function PhoneRadioMark({ on }) {
  return (
    <span aria-hidden="true" className={cn('grid size-6 flex-none place-items-center rounded-full border-2 border-solid text-surface', on ? 'border-primary bg-primary' : 'border-border-muted bg-surface')}>
      {on ? <Icon name="check" size={14} /> : null}
    </span>
  );
}

/** `.opt`: a radio card (one of several choices). Put the cards in a `role="radiogroup"` wrapper. */
export function PhoneOption({ selected, onSelect, title, hint, disabled }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        'flex min-h-14 w-full cursor-pointer items-center gap-3 rounded-md border-[1.5px] border-solid px-3.5 py-2.5 text-left font-[inherit] text-text disabled:cursor-not-allowed disabled:opacity-55',
        selected ? 'border-primary bg-primary-bg' : 'border-border-input bg-surface',
      )}
    >
      <span aria-hidden="true" className={cn('grid size-6 flex-none place-items-center rounded-full border-2 border-solid text-surface', selected ? 'border-primary bg-primary' : 'border-border-muted bg-surface')}>
        {selected ? <Icon name="check" size={14} /> : null}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <b className="text-lg">{title}</b>
        {hint ? <small className="text-sm text-text-muted">{hint}</small> : null}
      </span>
    </button>
  );
}

/** `.chip` filter row: items = [{ id, label }], one on. */
export function PhoneChips({ items, value, onChange, label, scroll = false, className }) {
  return (
    <div role="group" aria-label={label} className={cn('flex gap-2', scroll ? 'flex-nowrap overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden' : 'flex-wrap', className)}>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          aria-pressed={item.id === value}
          onClick={() => onChange(item.id)}
          className={cn(
            'flex min-h-11 flex-none cursor-pointer items-center rounded-pill border-[1.5px] border-solid px-3.5 font-[inherit] text-phone-md font-semibold whitespace-nowrap',
            item.id === value ? 'border-primary bg-primary-bg text-primary' : 'border-border-input bg-surface text-text-secondary',
          )}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

/** `.seg`: a full-bleed row of underlined tabs (H26-H29). Sits first in a page's content, flush under the header. */
export function PhoneSegmented({ items, value, onChange, label, idPrefix }) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className="-mt-[var(--deal-scroll-pad-y)] -mr-[var(--deal-scroll-pad-x)] -ml-[var(--deal-scroll-pad-left)] flex border-0 border-b border-solid border-border bg-surface px-2"
    >
      {items.map((item) => {
        const on = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={idPrefix ? `${idPrefix}-tab-${item.id}` : undefined}
            aria-selected={on}
            aria-controls={idPrefix ? `${idPrefix}-panel-${item.id}` : undefined}
            onClick={() => onChange(item.id)}
            className={cn(
              'grid min-h-11 flex-1 cursor-pointer place-items-center whitespace-nowrap border-0 border-b-[3px] border-solid bg-transparent font-[inherit] text-md font-semibold',
              on ? 'border-primary text-primary' : 'border-transparent text-text-muted',
            )}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

/** Wrap a plain <table> to read as a stack of cards on a phone: put `data-label` on each <td> (the column header) and
 * the label is drawn left of the value. Desktop and tablet keep the table. */
export const PHONE_CARD_TABLE = [
  'mobile:[&_table]:block mobile:[&_thead]:hidden mobile:[&_tbody]:block mobile:overflow-visible',
  'mobile:[&_tr]:block mobile:[&_tr]:border-b mobile:[&_tr]:border-border-subtle mobile:[&_tr]:px-4 mobile:[&_tr]:py-2.5',
  'mobile:[&_td]:flex mobile:[&_td]:items-baseline mobile:[&_td]:justify-between mobile:[&_td]:gap-3 mobile:[&_td]:border-0 mobile:[&_td]:px-0 mobile:[&_td]:py-1',
  'mobile:[&_td]:before:content-[attr(data-label)] mobile:[&_td]:before:text-sm mobile:[&_td]:before:text-text-muted',
].join(' ');
