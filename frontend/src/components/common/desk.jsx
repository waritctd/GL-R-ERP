import { Link } from 'react-router-dom';
import { cn } from '../../utils/cn.js';

// Desktop (>=1041px) building blocks of the approved desktop boards. Render them only behind
// useIsDesktop() or `min-[1041px]:` — the phone layout does not use them.

export const deskPage = 'grid min-w-0 max-w-[1320px] gap-[18px] text-md leading-[1.45]';
export const deskCols = 'grid grid-cols-[minmax(0,1fr)_340px] items-start gap-[18px]';
export const deskStack = 'grid min-w-0 content-start gap-[18px]';

export const deskTable = {
  table: 'w-full border-collapse text-sm',
  th: 'whitespace-nowrap border-0 border-y border-solid border-border-subtle bg-surface-muted px-3 py-2 text-left text-xs font-bold text-text-muted first:pl-5 last:pr-5',
  td: 'border-0 border-b border-solid border-border-subtle px-3 py-2.5 align-top [tr:last-child>&]:border-b-0 first:pl-5 last:pr-5',
  // add to a th or td for numbers and money
  num: 'whitespace-nowrap text-right tabular-nums',
  foot: 'border-0 border-t border-solid border-border-strong bg-surface-muted px-3 py-2.5 font-bold first:pl-5 last:pr-5',
  small: 'block text-xs text-text-muted',
};

const TAGS = {
  neutral: 'bg-surface-subtle text-icon-muted',
  now: 'bg-primary-bg text-info-dark',
  ok: 'bg-success-bg text-success-dark',
  warn: 'bg-warning-bg text-warning-dark',
  bad: 'bg-danger-bg text-danger-dark',
};

export function DeskTag({ tone = 'neutral', children }) {
  return <span className={cn('inline-flex min-h-[22px] items-center whitespace-nowrap rounded-pill px-[9px] text-xs font-bold', TAGS[tone])}>{children}</span>;
}

/** Breadcrumb over the title: `items` = [{ label, to? }]. */
export function DeskCrumb({ items }) {
  return (
    <nav aria-label="breadcrumb" className="flex items-center gap-2 text-sm text-text-muted">
      {items.map((item, i) => (
        <span key={item.label} className="flex items-center gap-2">
          {i > 0 ? <span aria-hidden="true">/</span> : null}
          {item.to ? <Link to={item.to} className="font-bold text-link no-underline">{item.label}</Link> : <span>{item.label}</span>}
        </span>
      ))}
    </nav>
  );
}

/** Page title row: title and one line under it on the left, controls on the right. */
export function DeskHead({ title, sub, children }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3.5">
      <div className="grid min-w-0 gap-1.5">
        <h1 className="m-0 text-2xl font-bold leading-[1.25] [overflow-wrap:anywhere]">{title}</h1>
        {sub ? <div className="text-md text-text-muted">{sub}</div> : null}
      </div>
      {children ? <div className="flex flex-wrap items-center gap-2.5">{children}</div> : null}
    </header>
  );
}

/** Bordered panel; `title` + right-hand `meta`. Children supply their own padding (table, DeskDl, DeskBody). */
export function DeskPanel({ title, meta, className, children, ...props }) {
  return (
    <section className={cn('min-w-0 rounded-md border border-solid border-border bg-surface', className)} {...props}>
      {title || meta ? (
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-5 pb-3.5 pt-4">
          <h2 className="m-0 text-lg font-bold">{title}</h2>
          {meta ? <span className="text-xs text-text-muted">{meta}</span> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export const deskBody = 'flex flex-col gap-3.5 px-5 pb-[18px]';
export const deskFoot = 'flex flex-wrap items-center justify-end gap-2.5 rounded-b-md border-0 border-t border-solid border-border-subtle bg-surface-muted px-5 py-3.5';

/** Fact list: `rows` = [[label, value]]; rows with an empty value are skipped. One column unless `cols={2}`. */
export function DeskDl({ rows, cols = 1 }) {
  return (
    <dl className={cn('m-0 grid', cols === 2 ? 'grid-cols-2' : 'grid-cols-1')}>
      {rows.filter(([, value]) => value != null && value !== '').map(([label, value]) => (
        <div key={label} className="grid min-w-0 content-start gap-0.5 border-0 border-t border-solid border-border-subtle px-5 py-[11px]">
          <dt className="text-xs text-text-muted">{label}</dt>
          <dd className="m-0 text-md font-bold [overflow-wrap:anywhere]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
