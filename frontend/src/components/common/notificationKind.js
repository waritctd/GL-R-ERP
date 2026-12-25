// spec 0035 (AC-11): แจ้งเตือน splits ต้องทำ from แจ้งให้ทราบ. The API carries no "needs action" flag, so the split is
// read from the notification's type, in this one place:
//   ต้องทำ       somebody asks you to decide (…_REQUESTED, …_SUBMITTED), something came back for you to fix
//                (…_REJECTED, …_RETURNED), a date was reached (…_DUE, …_DUE_TODAY, …_OVERDUE), or a job failed (…_FAILED).
//   แจ้งให้ทราบ   everything else: news about a งาน that asks nothing of you.
// A ต้องทำ notice stops being one when it is opened: the API cannot tell whether the work behind it was done.
const ACTION_TYPE = /(^|_)(REQUESTED|SUBMITTED|REJECTED|RETURNED|DUE|DUE_TODAY|OVERDUE|FAILED)$/;
// Types that ask for work but are not named that way: a price waiting for approval, a factory answer ready to cost,
// a factory mail ready to send, a line that was not delivered, a release note waiting to be published.
const ACTION_TYPES = new Set(['PRICE_PROPOSED', 'FACTORY_RESPONSE_READY_FOR_COSTING', 'FACTORY_EMAIL_READY', 'LINE_NOT_DELIVERED', 'PUBLISH_RELEASE_NOTE']);

/** Days a แจ้งให้ทราบ notice stays on the page before it files under one line. Nothing is deleted or marked read. */
export const NOTICE_FILE_AFTER_DAYS = 14;

export const isActionNotice = (item) => ACTION_TYPES.has(item?.type) || ACTION_TYPE.test(String(item?.type ?? ''));

/** ต้องทำ: an action notice not opened yet. The bell's number counts these, and only these. */
export const isTodoNotice = (item) => !item?.read && isActionNotice(item);

export const todoCount = (items) => (items ?? []).filter(isTodoNotice).length;

/**
 * The page's three parts. `todo`: ต้องทำ, newest first as served. `groups`: แจ้งให้ทราบ from the last
 * {@link NOTICE_FILE_AFTER_DAYS} days, one group per งาน (a notice with no งาน is its own group), in the order of each
 * group's newest notice. `filed`: older แจ้งให้ทราบ.
 */
export function splitNotices(items, now = Date.now()) {
  const cutoff = now - NOTICE_FILE_AFTER_DAYS * 86_400_000;
  const todo = [];
  const filed = [];
  const groups = new Map();
  for (const item of items ?? []) {
    if (isTodoNotice(item)) { todo.push(item); continue; }
    // An unread notice is never filed away unseen, however old.
    if (item.read && new Date(item.createdAt).getTime() < cutoff) { filed.push(item); continue; }
    const key = item.ticketId != null ? `ticket-${item.ticketId}` : `single-${item.id}`;
    if (!groups.has(key)) groups.set(key, { key, ticketCode: item.ticketCode ?? null, items: [] });
    groups.get(key).items.push(item);
  }
  return { todo, groups: [...groups.values()], filed };
}
