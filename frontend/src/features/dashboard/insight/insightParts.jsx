import { Panel } from '../../../components/common/Layout.jsx';
import { cn } from '../../../utils/cn.js';
import { barWidth, num } from './insightFormat.js';

/** The shared Panel (flush: header rule, body padded by the caller) + a footnote slot Panel does not have. */
export function InsightPanel({ title, side, children, foot, className, ...rest }) {
  return (
    <Panel flush title={title} actions={side ? <span className="text-xs text-text-muted">{side}</span> : null} className={cn('insight-rise', className)} {...rest}>
      {children}
      {foot ? <div className="border-t border-border-subtle px-5 py-2.5 text-xs text-text-muted mobile:px-3.5">{foot}</div> : null}
    </Panel>
  );
}

export const Pad = ({ children }) => <div className="px-5 py-4 mobile:px-3.5">{children}</div>;

/** The ONE progress bar: `part` of `whole`, grows in once (inert under reduced motion). A 0 / undefined ratio is an empty bar. */
export function ProgressBar({ part, whole, tone = 'bg-primary', label }) {
  return (
    <div className="h-2 rounded-pill bg-surface-subtle" role="img" aria-label={label}>
      <i className={cn('insight-grow block h-full rounded-pill', tone)} style={{ width: `${barWidth(part, whole)}%` }} />
    </div>
  );
}

/** Row of dashboard Figures as a <dl> band. */
export const FigureBand = ({ children }) => (
  <dl className="m-0 grid grid-cols-4 gap-x-6 gap-y-4 px-5 py-4 nav-drawer:grid-cols-2 mobile:grid-cols-1 mobile:px-3.5">{children}</dl>
);

/** Rows of [name, value, caption] as labelled bars against `max`. */
export function Bars({ rows, max }) {
  const top = max || Math.max(0, ...rows.map((r) => r[1]));
  return (
    <div className="grid gap-3">
      {rows.map(([name, value, caption], i) => (
        <div key={`${i}-${name}`} className="grid gap-1">
          <div className="flex justify-between gap-3 text-sm"><b>{name}</b><span className="tabular-nums text-text-muted">{caption}</span></div>
          <ProgressBar part={value} whole={top} label={`${name}: ${caption}`} />
        </div>
      ))}
    </div>
  );
}

/** Two bars per bucket (share of count vs share of value). */
export function Pairs({ rows, a, b }) {
  return (
    <div className="grid gap-3">
      {rows.map((x, i) => (
        <div key={`${i}-${x.b}`} className="grid gap-1 text-sm">
          <b>{x.b ?? '—'}</b>
          <div className="flex items-center gap-2"><div className="flex-1"><ProgressBar part={x.cnt} whole={100} tone="bg-primary/40" label={`${x.b ?? '—'}: ${a} ${num(x.cnt, '%')}`} /></div><em className="w-10 text-right text-xs not-italic tabular-nums">{num(x.cnt, '%')}</em></div>
          <div className="flex items-center gap-2"><div className="flex-1"><ProgressBar part={x.val} whole={100} label={`${x.b ?? '—'}: ${b} ${num(x.val, '%')}`} /></div><em className="w-10 text-right text-xs not-italic tabular-nums">{num(x.val, '%')}</em></div>
        </div>
      ))}
      <div className="flex gap-4 text-xs text-text-muted"><span>▮ {a}</span><span className="text-primary">▮ {b}</span></div>
    </div>
  );
}

// On a phone (board H42) each row becomes a card: the first cell is its title, every other cell a label / value line
// whose label is its column header, fed to CSS through --l2..--l9 (CSS only, so the semantic table stays for desktop).
const NTH = [2, 3, 4, 5, 6, 7, 8, 9];
const CARD = [
  'mobile:[&_table]:block mobile:[&_thead]:hidden mobile:[&_tbody]:block',
  'mobile:[&_tr]:block mobile:[&_tr]:border-b mobile:[&_tr]:border-border-subtle mobile:[&_tr]:px-3.5 mobile:[&_tr]:py-2.5',
  'mobile:[&_td]:flex mobile:[&_td]:items-baseline mobile:[&_td]:justify-between mobile:[&_td]:gap-3 mobile:[&_td]:border-0 mobile:[&_td]:px-0 mobile:[&_td]:py-0.5',
  'mobile:[&_td:first-child]:text-lg mobile:[&_td:first-child]:pb-1 mobile:[&_td>[role=img]]:w-1/2 mobile:[&_td>[role=img]]:self-center',
  'mobile:[&_td:not(:first-child)]:before:text-left mobile:[&_td:not(:first-child)]:before:text-sm mobile:[&_td:not(:first-child)]:before:text-text-muted',
  'mobile:[&_td:nth-child(2)]:before:content-[var(--l2)] mobile:[&_td:nth-child(3)]:before:content-[var(--l3)] mobile:[&_td:nth-child(4)]:before:content-[var(--l4)] mobile:[&_td:nth-child(5)]:before:content-[var(--l5)]',
  'mobile:[&_td:nth-child(6)]:before:content-[var(--l6)] mobile:[&_td:nth-child(7)]:before:content-[var(--l7)] mobile:[&_td:nth-child(8)]:before:content-[var(--l8)] mobile:[&_td:nth-child(9)]:before:content-[var(--l9)]',
].join(' ');

/** Semantic table in the dashboards' style; `cols` = [label, rightAligned?]. Cards on a phone. */
export function InsightTable({ cols, children, testId }) {
  const labels = Object.fromEntries(NTH.map((n) => [`--l${n}`, JSON.stringify(cols[n - 1]?.[0] ?? '')]));
  return (
    <div className={cn('overflow-x-auto mobile:overflow-visible', CARD)} style={labels}>
      <table data-testid={testId} className="w-full border-collapse text-sm">
        <thead>
          <tr>{cols.map(([label, right]) => <th key={label} className={cn('border-b border-border px-5 py-2.5 text-xs font-bold text-text-muted mobile:px-3.5', right ? 'text-right' : 'text-left')}>{label}</th>)}</tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
export const Td = ({ right, className, children, ...p }) => (
  <td className={cn('border-b border-border-subtle px-5 py-2.5 mobile:px-3.5', right && 'text-right tabular-nums', className)} {...p}>{children}</td>
);
export const Small = ({ children }) => <span className="ml-1.5 text-xs text-text-muted">{children}</span>;
