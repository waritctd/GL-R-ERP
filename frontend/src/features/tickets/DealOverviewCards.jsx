/* Tokens only. The three small cards of the ภาพรวม board (RV1): เอกสารของงาน, ความเคลื่อนไหวล่าสุด, ผู้ติดต่อ.
 * Layout only: the page decides which rows exist and who may see them (sections.* / canViewDealTracking).
 */
import { Link } from 'react-router-dom';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { thaiMonths } from '../../utils/format.js';
import { EVENT_KIND_LABEL } from './DealHistoryPanel.jsx';
import { PARTY_ROLE_LABEL } from './dealPartyMeta.js';

const CARD = 'overflow-hidden rounded-md border border-border bg-surface mobile:border-0 mobile:bg-transparent mobile:overflow-visible';
const LIST = 'm-0 list-none divide-y divide-border-subtle p-0 mobile:overflow-hidden mobile:rounded-md mobile:border mobile:border-border mobile:bg-surface';
const ROW = 'flex min-h-14 items-center gap-3 px-4 py-2.5';

function CardShell({ title, testId, children }) {
  return (
    <section className={CARD} data-testid={testId}>
      <h2 className="m-0 border-b border-border-subtle px-4 py-3 text-md font-extrabold mobile:border-0 mobile:px-1 mobile:pb-2 mobile:pt-0 mobile:text-[0.8125rem] mobile:font-bold mobile:text-text-secondary">{title}</h2>
      {children}
    </section>
  );
}

/** "5 ธ.ค." — day and short Thai month, no year (the card is "latest"). */
function shortDay(value) {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '' : `${d.getDate()} ${thaiMonths[d.getMonth()]}`;
}

/** `rows`: { key, title, sub, pill?: { label, tone }, to?, onOpen?, busy? }. A row opens by link or handler. */
export function DealDocumentsCard({ rows, isPhone }) {
  if (!rows.length) return null;
  return (
    <CardShell title="เอกสารของงาน" testId="deal-documents-card">
      <ul className={LIST}>
        {rows.map((row) => (
          <li key={row.key} className={ROW} data-testid={`deal-document-${row.key}`}>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <b className="text-base [overflow-wrap:anywhere]">{row.title}</b>
              <small className="text-xs text-text-muted tabular-nums">{row.sub}</small>
            </span>
            {isPhone && row.pill ? <StatusBadge tone={row.pill.tone}>{row.pill.label}</StatusBadge> : null}
            {!isPhone ? (row.to ? (
              <Link to={row.to} className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-border px-3 text-sm font-bold text-text no-underline">
                <Icon name="fileText" size={14} />เปิดดู
              </Link>
            ) : (
              <Button type="button" variant="secondary" size="sm" disabled={row.busy} onClick={row.onOpen}>
                <Icon name="fileText" size={14} />{row.busy ? 'กำลังเปิด…' : 'เปิดดู'}
              </Button>
            )) : null}
          </li>
        ))}
      </ul>
      {/* Phone: the whole row opens, the pill is the status; a second tap target keeps it one tap. */}
    </CardShell>
  );
}

/** The newest `limit` entries of ticket.events (the page passes them sorted newest first) and a link to the full history. */
export function RecentActivityCard({ events, onShowAll, limit = 4 }) {
  const rows = events.slice(0, limit);
  if (!rows.length) return null;
  return (
    <CardShell title="ความเคลื่อนไหวล่าสุด" testId="deal-recent-card">
      <ul className={LIST}>
        {rows.map((event) => (
          <li key={event.id} className={ROW}>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <b className="text-base [overflow-wrap:anywhere]">{EVENT_KIND_LABEL[event.kind] ?? event.kind}</b>
              {event.actorName ? <small className="text-xs text-text-muted">{event.actorName}</small> : null}
            </span>
            <span className="shrink-0 text-xs text-text-muted tabular-nums">{shortDay(event.createdAt)}</span>
          </li>
        ))}
      </ul>
      {onShowAll ? (
        <div className="border-t border-border-subtle px-4 py-2 mobile:border-0 mobile:px-1">
          <Button type="button" variant="text" size="sm" className="min-h-11 text-sm font-bold" data-testid="deal-recent-all" onClick={onShowAll}>
            ดูประวัติทั้งหมด
          </Button>
        </div>
      ) : null}
    </CardShell>
  );
}

/** Party contacts (contactName set), else the deal's own contact. A phone is a tel: link, so a tap calls. */
export function DealContactsCard({ parties = [], fallback = null, isPhone }) {
  const fromParties = parties.filter((p) => p.contactName).map((p) => ({
    key: `party-${p.id}`,
    name: p.contactName,
    role: p.contactPosition || PARTY_ROLE_LABEL[p.role] || '',
    phone: p.contactPhone || null,
  }));
  const contacts = fromParties.length > 0 ? fromParties
    : (fallback?.name ? [{ key: 'deal', name: fallback.name, role: '', phone: fallback.phone || null }] : []);
  if (!contacts.length) return null;
  return (
    <CardShell title="ผู้ติดต่อ" testId="deal-contacts-card">
      <ul className={LIST}>
        {contacts.map((c) => (
          <li key={c.key} className={ROW}>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <b className="text-base [overflow-wrap:anywhere]">{c.role && isPhone ? `${c.name} · ${c.role}` : c.name}</b>
              {c.role && !isPhone ? <small className="text-xs text-text-muted">{c.role}</small> : null}
              {isPhone && c.phone ? <small className="text-xs text-text-muted tabular-nums">{c.phone}</small> : null}
            </span>
            {c.phone ? (
              <a href={`tel:${c.phone.replace(/[^\d+]/g, '')}`} className="inline-flex min-h-11 items-center px-1 text-sm font-bold text-link no-underline tabular-nums">
                {isPhone ? 'โทร' : c.phone}
              </a>
            ) : null}
          </li>
        ))}
      </ul>
    </CardShell>
  );
}
