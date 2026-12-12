/* Tokens only. Feedback #119 (phone design IR3): the three cards the warehouse reads on a round, past DRAFT. Whom the
 * tax invoice is in (the name and address; the tax id and branch stay with the issuer), where the goods go (map and
 * copy), and whom to call (tel: links). Every reader of the round sees them; only sales writes them, on the sheet.
 */
import { useEffect, useState } from 'react';
import { buttonVariants, Button } from '../../../components/common/Button.jsx';
import { Icon } from '../../../components/common/Icon.jsx';
import { cn } from '../../../utils/cn.js';
import { mapHref, telHref } from '../../warehouse/tripText.jsx';

const CARD = 'flex flex-col gap-2 rounded-md border border-border bg-surface px-4 py-3';
const TITLE = 'm-0 flex items-baseline justify-between gap-2 px-1 text-[0.8125rem] font-bold text-text-secondary';
const SOURCE_LABEL = { INVOICE_ADDRESS: 'ที่อยู่ใบกำกับ', PREVIOUS_ROUND: 'เหมือนคำขอก่อน', TYPED: 'ฝ่ายขายระบุ' };

function Card({ title, meta = null, children, testId }) {
  return (
    <section className="flex flex-col gap-2" aria-label={title} data-testid={testId}>
      <h3 className={TITLE}>{title}{meta ? <span className="font-normal text-text-muted">{meta}</span> : null}</h3>
      <div className={CARD}>{children}</div>
    </section>
  );
}

/** Copies `text`, and says so for a moment. */
export function CopyButton({ text, label = 'คัดลอก', className = '' }) {
  const [state, setState] = useState(null); // 'done' | 'failed'
  // Cleared after a moment, so the next copy is announced again.
  useEffect(() => {
    if (!state) return undefined;
    const t = setTimeout(() => setState(null), 2500);
    return () => clearTimeout(t);
  }, [state]);
  const copy = async () => {
    setState(null);
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
      await navigator.clipboard.writeText(text);
      setState('done');
    } catch {
      setState('failed');
    }
  };
  return (
    <Button type="button" variant="secondary" className={cn('min-h-11 gap-2', className)} onClick={copy}>
      <Icon name="copy" size={16} />
      {label}
      {state ? <span role="status" className="sr-only">{state === 'done' ? 'คัดลอกแล้ว' : 'คัดลอกไม่สำเร็จ'}</span> : null}
    </Button>
  );
}

export function RoundDeliveryCards({ round }) {
  const contacts = round.deliveryContacts ?? [];
  const map = round.customerPickup ? null : mapHref(round);
  return (
    <div className="flex flex-col gap-4" data-testid="round-delivery-cards">
      {round.customerName ? (
        <Card title="ออกใบกำกับในนาม" testId="round-buyer">
          <b className="text-lg leading-snug [overflow-wrap:anywhere]">{round.customerName}</b>
          {round.customerAddress ? <p className="m-0 text-[0.9375rem] [overflow-wrap:anywhere]">{round.customerAddress}</p> : null}
          <p className="m-0 text-[0.8125rem] text-text-muted">เลขผู้เสียภาษีและสาขา อยู่ที่ผู้ออกใบกำกับ</p>
        </Card>
      ) : null}
      <Card title="ส่งของที่" meta={round.customerPickup ? null : SOURCE_LABEL[round.deliveryAddressSource] ?? null} testId="round-delivery-place">
        {round.customerPickup ? <b className="text-base">ลูกค้ามารับเอง</b>
          : round.deliveryAddress ? <p className="m-0 whitespace-pre-wrap text-[0.9375rem] [overflow-wrap:anywhere]">{round.deliveryAddress}</p>
            : <p className="m-0 text-[0.9375rem] text-text-muted">ยังไม่ระบุที่ส่ง ดูหมายเหตุจากฝ่ายขาย</p>}
        {map ? (
          <div className="flex gap-2">
            <a href={map} target="_blank" rel="noreferrer" className={cn(buttonVariants({ variant: 'secondary' }), 'min-h-11 flex-1 gap-2')}>
              <Icon name="mapPin" size={16} />เปิดแผนที่
            </a>
            {round.deliveryAddress ? <CopyButton text={round.deliveryAddress} className="flex-1" /> : null}
          </div>
        ) : null}
      </Card>
      {contacts.length ? (
        <Card title="ติดต่อตอนส่ง" meta={`${contacts.length} คน`} testId="round-delivery-contacts">
          <ul className="m-0 flex list-none flex-col divide-y divide-border-subtle p-0">
            {contacts.map((c, i) => (
              <li key={i} className="flex min-h-14 items-center gap-3 py-1">
                <span className="flex min-w-0 flex-1 flex-col">
                  <b className="text-[0.9375rem] [overflow-wrap:anywhere]">{c.name}</b>
                  <small className="text-sm text-text-muted">{[c.role, c.phone].filter(Boolean).join(' · ')}</small>
                </span>
                {c.phone ? (
                  <a href={telHref(c.phone)} aria-label={`โทรหา${c.name} ${c.phone}`}
                    className="grid size-12 flex-none place-items-center rounded-full bg-success-bg text-success-dark">
                    <Icon name="phone" size={18} />
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}
