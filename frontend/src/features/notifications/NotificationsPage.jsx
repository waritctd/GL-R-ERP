import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { SALES_ENABLED } from '../../app/features.js';
import { Button } from '../../components/common/Button.jsx';
import { EmptyState } from '../../components/common/EmptyState.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { notificationsQueryOptions, timeAgo, useMarkNotificationsRead } from '../../components/common/NotificationBell.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { PhoneActionBar, PhoneHeader, PhoneLargeTitle } from '../../components/layout/PhoneShell.jsx';
import { cn } from '../../utils/cn.js';
import { headerRoleLabel } from '../../utils/format.js';

// The แจ้งเตือน tab (M04 for roles that work on deals, M79 for self-service), reading the bell's cache. The API has
// no "needs action" flag, so ต้องทำ / เปิดแล้ว is unread / read, and a row's title is the message's first line.
function Row({ item, onOpen, top }) {
  const [first, ...rest] = (item.message ?? '').split('\n');
  return (
    <li className="border-t border-border-subtle first:border-t-0">
      <button
        type="button"
        onClick={() => onOpen(item)}
        className={cn(
          'flex min-h-14 w-full cursor-pointer gap-3 border-0 bg-transparent px-4 py-2.5 text-left text-text',
          top ? 'items-start' : 'items-center',
          'focus-visible:outline-none focus-visible:shadow-[inset_0_0_0_3px_var(--color-indigo-ring)]',
        )}
      >
        {item.read ? null : <span className="flex-none self-start"><StatusBadge tone="warning">ใหม่</StatusBadge></span>}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <b className={cn('text-lg', item.read ? 'font-semibold' : 'font-bold')}>{first}</b>
          {rest.length ? <small className="whitespace-pre-line text-sm text-text-muted">{rest.join('\n')}</small> : null}
          <small className="text-sm text-text-muted">
            {item.ticketCode ? <><code className="font-mono">{item.ticketCode}</code> · </> : null}
            {timeAgo(item.createdAt)}
          </small>
        </span>
        <Icon name="chevronRight" size={18} className="flex-none text-text-muted" />
      </button>
    </li>
  );
}

function Section({ title, note, items, onOpen, top }) {
  if (!items.length) return null;
  return (
    <section className="grid gap-2">
      <h2 className="m-0 flex items-baseline justify-between px-1 text-sm font-bold text-text-secondary">
        {title}
        {note ? <span className="font-normal text-text-muted">{note}</span> : null}
      </h2>
      <ul className="m-0 list-none overflow-hidden rounded-md border border-border bg-surface p-0">
        {items.map((item) => <Row key={item.id} item={item} onOpen={onOpen} top={top} />)}
      </ul>
    </section>
  );
}

export function NotificationsPage({ user, employee }) {
  const navigate = useNavigate();
  const items = useQuery(notificationsQueryOptions).data ?? [];
  const markRead = useMarkNotificationsRead();
  const unread = items.filter((n) => !n.read);
  const read = items.filter((n) => n.read);
  const workInbox = SALES_ENABLED && !['employee', 'hr'].includes(user.role);

  const open = (item) => {
    if (!item.read) markRead.mutate([item.id]);
    if (item.link) navigate(item.link);
  };

  return (
    <div className="grid max-w-3xl gap-4">
      {workInbox ? (
        <>
          <PhoneHeader title="แจ้งเตือน" />
          <PhoneLargeTitle title="งานที่รอคุณ" subtitle={`${employee?.divisionTh || headerRoleLabel(user, employee)} · ${unread.length} เรื่องยังไม่ได้เปิด`} />
        </>
      ) : (
        <>
          <PhoneHeader title="การแจ้งเตือน" />
          <div className="mobile:hidden"><PhoneLargeTitle title="การแจ้งเตือน" /></div>
        </>
      )}
      {items.length === 0 ? <EmptyState icon="bell" title="ไม่มีการแจ้งเตือน" /> : null}
      <Section title={workInbox ? 'ต้องทำ' : 'ยังไม่ได้อ่าน'} note={workInbox || !unread.length ? null : `${unread.length} รายการใหม่`} items={unread} onOpen={open} top={!workInbox} />
      <Section title={workInbox ? 'เปิดแล้ว' : 'อ่านแล้ว'} items={read} onOpen={open} />
      {!workInbox && unread.length ? (
        <PhoneActionBar>
          <Button onClick={() => markRead.mutate(unread.map((n) => n.id))} disabled={markRead.isPending}>อ่านทั้งหมด</Button>
        </PhoneActionBar>
      ) : null}
    </div>
  );
}
