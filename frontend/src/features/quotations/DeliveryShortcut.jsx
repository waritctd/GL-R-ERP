import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Icon } from '../../components/common/Icon.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { cn } from '../../utils/cn.js';
import { deliveryShortcutPath, outboundCount } from '../fulfilment/shippingView.js';
import { FIN_TABS } from './finTabs.js';

// เอกสารขาย ⇄ การขนส่ง › ส่งของออก: navigation only (request #140 Q5). Shown to those who read both pages.

const chip = (active) => cn('inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full border border-solid px-3 text-sm no-underline',
  active ? 'border-primary bg-primary-subtle font-bold text-primary' : 'border-border bg-surface text-text');
const tab = (active) => cn('-mb-px inline-flex min-h-11 items-center gap-2 border-0 border-b-[3px] border-solid bg-transparent px-4 text-[15px] font-bold no-underline',
  active ? 'border-b-primary text-primary' : 'border-b-transparent text-text-muted hover:text-text');
const countOf = (count) => (Number.isFinite(count) ? <span className="tabular-nums">{count}</span> : null);

/** The งานจัดส่ง link at the end of the เอกสารขาย › การเงิน tab row. */
export function DeliveryShortcutTab({ user }) {
  const isMobile = useIsMobile();
  const path = deliveryShortcutPath(user);
  const { data } = useQuery({ queryKey: queryKeys.deliveryTripsHome(), queryFn: () => api.deliveryTrips.home(), enabled: path != null, retry: false });
  if (path == null) return null;
  const count = outboundCount(data);
  return (
    <Link to={path} data-testid="fin-delivery" className={isMobile ? chip(false) : tab(false)}>
      งานจัดส่ง
      {Number.isFinite(count) ? (isMobile ? countOf(count) : <span className="tabular-nums rounded-full bg-surface-subtle px-1.5 text-2xs text-text-muted">{count}</span>) : null}
      <Icon name="externalLink" size={14} />
    </Link>
  );
}

/** The top of ส่งของออก: back to เอกสารขาย, its three finance lists, and this page as the current one. */
export function SalesDocsRow({ user, count }) {
  const isMobile = useIsMobile();
  const current = useRef(null);
  const show = deliveryShortcutPath(user) != null;
  useEffect(() => { if (isMobile) current.current?.scrollIntoView?.({ inline: 'end', block: 'nearest' }); }, [isMobile, show]);
  if (!show) return null;
  const back = <><Icon name="chevronLeft" size={16} />เอกสารขาย</>;
  const links = FIN_TABS.map((t) => (
    <Link key={t.key} to={`/quotations?view=finance&fin=${t.key}`} className={isMobile ? chip(false) : tab(false)}>{t.label}</Link>
  ));
  const marker = <span ref={current} aria-current="page" className={isMobile ? chip(true) : tab(true)}>งานจัดส่ง{countOf(count)}</span>;
  return isMobile ? (
    <nav aria-label="เอกสารขาย" data-testid="sales-docs-row" className="flex gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <Link to="/quotations?view=finance" className="inline-flex min-h-11 shrink-0 items-center gap-1 px-2 text-sm font-bold text-text no-underline">{back}</Link>
      {links}{marker}
    </nav>
  ) : (
    <nav aria-label="เอกสารขาย" data-testid="sales-docs-row" className="flex min-h-11 items-center rounded-md border border-border bg-surface px-2">
      <Link to="/quotations?view=finance" className="mr-2 inline-flex min-h-11 items-center gap-1 border-0 border-r border-solid border-border pr-3 text-[15px] font-bold text-text no-underline">{back}</Link>
      {links}{marker}
    </nav>
  );
}
