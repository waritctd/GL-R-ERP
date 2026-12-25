import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { SALES_ENABLED } from '../../app/features.js';
import { Button } from '../../components/common/Button.jsx';
import { EmptyState } from '../../components/common/EmptyState.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { notificationsQueryOptions, timeAgo, useMarkNotificationsRead } from '../../components/common/NotificationBell.jsx';
import { NOTICE_FILE_AFTER_DAYS, splitNotices } from '../../components/common/notificationKind.js';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { PhoneActionBar, PhoneHeader, PhoneLargeTitle } from '../../components/layout/PhoneShell.jsx';
import { cn } from '../../utils/cn.js';
import { headerRoleLabel } from '../../utils/format.js';

// The แจ้งเตือน tab (M04 for roles that work on deals, M79 for self-service), reading the bell's cache. spec 0035:
// ต้องทำ on top (notificationKind.js decides), then แจ้งให้ทราบ with one group per งาน, then one line for the news
// older than 14 days. A row's title is the message's first line.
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

function Section({ title, note, children }) {
  return (
    <section className="grid gap-2" aria-label={title}>
      <h2 className="m-0 flex items-baseline justify-between px-1 text-sm font-bold text-text-secondary">
        {title}
        {note ? <span className="font-normal text-text-muted">{note}</span> : null}
      </h2>
      <ul className="m-0 list-none overflow-hidden rounded-md border border-border bg-surface p-0">{children}</ul>
    </section>
  );
}

/** แจ้งให้ทราบ about one งาน: its newest notice as the row, the rest behind "อีก n เรื่อง". */
function Group({ group, onOpen }) {
  const [openGroup, setOpenGroup] = useState(false);
  const [latest, ...earlier] = group.items;
  return (
    <>
      <Row item={latest} onOpen={onOpen} />
      {earlier.length ? (
        <li className="border-t border-border-subtle">
          <button
            type="button"
            aria-expanded={openGroup}
            data-testid={`notice-group-${group.key}`}
            onClick={() => setOpenGroup((v) => !v)}
            className="flex min-h-11 w-full cursor-pointer items-center gap-2 border-0 bg-surface-subtle px-4 text-left text-sm font-bold text-text-secondary"
          >
            <Icon name={openGroup ? 'chevronUp' : 'chevronDown'} size={14} />
            {`${group.ticketCode ?? 'งานเดียวกัน'} · อีก ${earlier.length} เรื่อง`}
          </button>
        </li>
      ) : null}
      {openGroup ? earlier.map((item) => <Row key={item.id} item={item} onOpen={onOpen} />) : null}
    </>
  );
}

export function NotificationsPage({ user, employee }) {
  const navigate = useNavigate();
  const items = useQuery(notificationsQueryOptions).data ?? [];
  const markRead = useMarkNotificationsRead();
  const [showFiled, setShowFiled] = useState(false);
  const { todo, groups, filed } = splitNotices(items);
  const unread = items.filter((n) => !n.read);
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
          <PhoneLargeTitle title="งานที่รอคุณ" subtitle={`${employee?.divisionTh || headerRoleLabel(user, employee)} · ต้องทำ ${todo.length} เรื่อง`} />
        </>
      ) : (
        <>
          <PhoneHeader title="การแจ้งเตือน" />
          <div className="mobile:hidden"><PhoneLargeTitle title="การแจ้งเตือน" /></div>
        </>
      )}
      {items.length === 0 ? <EmptyState icon="bell" title="ไม่มีการแจ้งเตือน" /> : null}
      {todo.length ? (
        <Section title="ต้องทำ" note={`${todo.length} เรื่อง`}>
          {todo.map((item) => <Row key={item.id} item={item} onOpen={open} top={!workInbox} />)}
        </Section>
      ) : items.length ? <p className="m-0 px-1 text-sm font-bold text-text-muted">ไม่มีเรื่องที่ต้องทำ</p> : null}
      {groups.length ? (
        <Section title="แจ้งให้ทราบ" note={`${NOTICE_FILE_AFTER_DAYS} วันล่าสุด`}>
          {groups.map((group) => <Group key={group.key} group={group} onOpen={open} />)}
        </Section>
      ) : null}
      {filed.length ? (
        <section className="grid gap-2" aria-label="เก่ากว่า 14 วัน">
          <button
            type="button"
            aria-expanded={showFiled}
            data-testid="notice-filed-line"
            onClick={() => setShowFiled((v) => !v)}
            className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 rounded-md border border-dashed border-border bg-surface px-4 text-left text-sm font-bold text-text-secondary hover:bg-surface-hover"
          >
            <span>{`เก่ากว่า ${NOTICE_FILE_AFTER_DAYS} วัน ${filed.length} เรื่อง`}</span>
            <Icon name={showFiled ? 'chevronUp' : 'chevronDown'} size={14} />
          </button>
          {showFiled ? (
            <ul className="m-0 list-none overflow-hidden rounded-md border border-border bg-surface p-0">
              {filed.map((item) => <Row key={item.id} item={item} onOpen={open} />)}
            </ul>
          ) : null}
        </section>
      ) : null}
      {!workInbox && unread.length ? (
        <PhoneActionBar>
          <Button onClick={() => markRead.mutate(unread.map((n) => n.id))} disabled={markRead.isPending}>อ่านทั้งหมด</Button>
        </PhoneActionBar>
      ) : null}
    </div>
  );
}
