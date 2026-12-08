/* Tokens only. One trip (canvas WH4/WH5): delay an order, or press ส่งของแล้ว once for all the others. */
import { useEffect, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { ConfirmDialog } from '../../components/common/ConfirmDialog.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { PHONE_BTN, PILL_TONE, PhoneCard, PhoneKv, PhonePill, PhoneSection } from '../../components/common/phone.jsx';
import { PhoneActionBar, PhoneHeader } from '../../components/layout/PhoneShell.jsx';
import { useLocation } from 'react-router-dom';
import { formatThaiDate } from '../../utils/format.js';
import { Button, buttonVariants } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { cn } from '../../utils/cn.js';
import { CopyButton } from '../tickets/delivery/RoundDeliveryCards.jsx';
import { useIsDesktop } from '../../hooks/useIsMobile.js';
import { dowDate, mapHref, NameModeSwitch, roundNames, RoundText, stopsText, telHref, tripDayLabel, useNameMode } from './tripText.jsx';

const LINK_BTN = cn(buttonVariants({ variant: 'secondary' }), 'min-h-11 flex-1 gap-2');
const DESK_BTN = cn(buttonVariants({ variant: 'secondary' }), 'min-h-10 gap-2');
const TH = 'border-0 border-b border-solid border-border px-4 py-2.5 text-left text-xs font-bold text-text-muted';
const TD = 'border-0 border-b border-solid border-border-subtle px-4 py-3.5 align-top';

/** IR8: one stop as a table row, # · name and project · where · whom · its actions. */
function StopRow({ index, round: r, open, busy, readOnly, refused, onDelay, onOpenOrder }) {
  const { lead, second } = roundNames(r, useNameMode());
  const map = r.customerPickup ? null : mapHref(r);
  const contacts = r.deliveryContacts ?? [];
  return (
    <tr className={r.state === 'DELAYED' ? 'bg-surface-subtle' : ''}>
      <td className={cn(TD, 'w-11 font-bold text-primary')}>{index + 1}</td>
      <td className={TD}>
        {readOnly ? <b className="block [overflow-wrap:anywhere]">{lead}</b> : (
          <button type="button" className="cursor-pointer border-0 bg-transparent p-0 text-left font-[inherit] font-bold text-link [overflow-wrap:anywhere]" onClick={() => onOpenOrder(r)}>{lead}</button>
        )}
        {second ? <small className="block text-[0.8125rem] text-text-secondary">{second}</small> : null}
        <small className="block text-xs text-text-muted">
          {[r.displayCode, `รอบส่งที่ ${r.roundNo}`, Number(r.remaining) > 0 ? `${Number(r.remaining).toLocaleString('en-US')} แผ่น` : null,
            r.ownerName ? `ฝ่ายขาย ${r.ownerName}` : null].filter(Boolean).join(' · ')}
          {r.state === 'DELIVERED' ? ' · ส่งแล้ว' : r.state === 'DELAYED' ? ' · เลื่อนส่ง' : ''}
        </small>
        {Number(r.laterQty) > 0 ? <small className="block text-xs font-bold text-warning">ส่งบางส่วน · เหลือรอบหลัง {Number(r.laterQty).toLocaleString('en-US')}</small> : null}
        {r.requestedDate ? <small className="block text-xs font-bold">{r.customerPickup ? 'ลูกค้าจะมารับ' : 'ต้องการให้ส่ง'} {formatThaiDate(r.requestedDate)}</small> : null}
        {refused ? <p role="alert" className="m-0 mt-1 text-sm text-danger">ยังส่งไม่ได้: {refused.reason}</p> : null}
      </td>
      <td className={cn(TD, 'max-w-75 [overflow-wrap:anywhere]')}>
        {r.customerPickup ? 'ลูกค้ามารับเอง' : r.deliveryAddress || <span className="text-text-muted">ยังไม่ระบุที่ส่ง · ดูหมายเหตุ</span>}
        {r.note ? <small className="block text-xs text-text-muted">{r.note}</small> : null}
      </td>
      <td className={TD}>
        {contacts.length ? contacts.map((c, i) => (
          <span key={i} className="block">
            <b className="block">{c.name}{c.role ? <span className="font-normal text-text-muted"> ({c.role})</span> : null}</b>
            {c.phone ? <a href={telHref(c.phone)} className="text-xs text-link" aria-label={`โทรหา${c.name} ${c.phone}`}>{c.phone}</a> : null}
          </span>
        )) : '-'}
      </td>
      <td className={cn(TD, 'whitespace-nowrap text-right')}>
        <span className="inline-flex gap-1.5">
          {map ? <a href={map} target="_blank" rel="noreferrer" className={DESK_BTN}><Icon name="mapPin" size={16} />แผนที่</a> : null}
          {open && r.state === 'PLANNED' ? <Button type="button" variant="secondary" className="min-h-10" disabled={busy} onClick={() => onDelay(r, true)}>เลื่อนส่ง</Button> : null}
          {open && r.state === 'DELAYED' ? <Button type="button" variant="text" className="min-h-10" disabled={busy} onClick={() => onDelay(r, false)}>ยกเลิกการเลื่อน</Button> : null}
        </span>
      </td>
    </tr>
  );
}

/** Feedback #119 (IR4): a stop's contacts and its โทร and แผนที่ buttons; `children` is the stop's own action (เลื่อนส่ง). */
function StopDetail({ round, children }) {
  const contacts = round.deliveryContacts ?? [];
  const call = contacts.find((c) => c.phone);
  const map = round.customerPickup ? null : mapHref(round);
  return (
    <>
      {contacts.length ? (
        <small className="block text-[0.8125rem] text-text-muted" data-testid="stop-contacts">
          ติดต่อ {contacts.map((c) => [c.name, c.phone].filter(Boolean).join(' ')).join(', ')}
        </small>
      ) : null}
      {call || map || children ? (
        <div className="flex gap-2">
          {call ? <a href={telHref(call.phone)} className={LINK_BTN} aria-label={`โทรหา${call.name} ${call.phone}`}><Icon name="phone" size={16} />โทร</a> : null}
          {map ? <a href={map} target="_blank" rel="noreferrer" className={LINK_BTN}><Icon name="mapPin" size={16} />แผนที่</a> : null}
          {children}
        </div>
      ) : null}
    </>
  );
}

/** `asPage` (a phone, WH4): the trip fills the screen under its own header and sticky button instead of opening a sheet. */
/** `desk`: the desktop page (IR8); by default whenever the screen is desktop, a host that keeps the sheet passes false. */
export function TripSheet({ asPage = false, desk: deskProp = null, readOnly = false, trip, today, onClose, onEdit, onChanged, onDelivered, onOpenOrder }) {
  const [confirm, setConfirm] = useState(null); // 'deliver' | 'cancel'
  // IR8: on desktop the trip is a page with a table of stops (the home steps aside); a tablet keeps the sheet.
  const isDesktop = useIsDesktop();
  const desk = !asPage && (deskProp ?? isDesktop);
  const deskRef = useRef(null);
  // The page stands where the home was: start at its top, and Esc goes back as it closed the sheet.
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });
  useEffect(() => {
    if (desk) deskRef.current?.scrollIntoView?.({ block: 'start' });
  }, [desk, trip.id]);
  useEffect(() => {
    if (!desk) return undefined;
    const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('[role="dialog"]')) closeRef.current(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [desk]);
  const location = useLocation();
  const [results, setResults] = useState([]);
  const delay = useMutation({
    mutationFn: ({ roundId, delayed }) => api.deliveryTrips.delay(trip.id, roundId, delayed),
    onSettled: onChanged,
  });
  const deliver = useMutation({
    mutationFn: () => api.deliveryTrips.deliver(trip.id),
    onSuccess: (res) => { setResults(res.results); onDelivered(res.trip); },
    onSettled: () => { setConfirm(null); return onChanged(); },
  });
  const cancel = useMutation({
    mutationFn: () => api.deliveryTrips.cancel(trip.id),
    onSuccess: onClose,
    onSettled: () => { setConfirm(null); return onChanged(); },
  });
  const open = trip.status === 'OPEN' && !readOnly;
  const planned = trip.rounds.filter((r) => r.state === 'PLANNED');
  const delivered = results.filter((r) => r.delivered).length;
  const blocked = results.filter((r) => !r.delivered);
  const busy = delay.isPending || deliver.isPending || cancel.isPending;
  const error = delay.error?.message || deliver.error?.message || cancel.error?.message;
  const deliveredOn = trip.deliveryDate < today ? trip.deliveryDate : today;

  const stateOf = (r) => (r.state === 'DELIVERED' ? { tone: 'ok', text: 'ส่งแล้ว' } : r.state === 'DELAYED' ? { tone: 'warn', text: 'เลื่อนส่ง' } : null);
  const closeTo = (() => { const q = new URLSearchParams(location.search); q.delete('trip'); return `${location.pathname}${q.size ? `?${q}` : ''}`; })();
  const willSend = trip.rounds.filter((r) => r.state === 'PLANNED').length;
  const delayedCount = trip.rounds.filter((r) => r.state === 'DELAYED').length;
  const pageBody = (
    <div className="grid gap-4" data-testid="trip-page">
      <PhoneHeader title={`รอบส่ง ${formatThaiDate(trip.deliveryDate).replace(/ \d{4}$/, '')}`} back={{ to: closeTo, label: 'กลับ' }}
        action={open ? <Button type="button" variant="text" className="min-h-11 px-3" disabled={busy} onClick={onEdit}>แก้ไข</Button> : undefined} />
      <PhoneCard>
        <div className="grid gap-2 px-4 py-3.5">
          <header className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="m-0 text-lg font-bold leading-[1.25]">{trip.route}</h1>
            <PhonePill tone={tripDayLabel(trip, today) === 'ส่งแล้ว' ? 'ok' : tripDayLabel(trip, today) === 'ค้างส่ง' ? 'bad' : 'info'}>{tripDayLabel(trip, today)}</PhonePill>
          </header>
          <PhoneKv label="วันที่ส่ง">{formatThaiDate(trip.deliveryDate)}</PhoneKv>
          {trip.timeSlot ? <PhoneKv label="ช่วงเวลา">{trip.timeSlot}</PhoneKv> : null}
          {trip.vehicle ? <PhoneKv label="รถและคนขับ">{trip.vehicle}</PhoneKv> : null}
          {trip.note ? <p className="m-0 text-phone-md text-text-secondary">หมายเหตุ: {trip.note}</p> : null}
        </div>
      </PhoneCard>
      {results.length ? (
        <p role="status" className="m-0 rounded-md border border-border bg-surface-subtle px-3 py-2 text-sm">
          บันทึกส่งของแล้ว {delivered} ออเดอร์{blocked.length ? ` · ยังบันทึกไม่ได้ ${blocked.length} ออเดอร์` : ''}
        </p>
      ) : null}
      <PhoneSection title="ออเดอร์ในรอบนี้" meta={`จะส่ง ${willSend}${delayedCount ? ` · เลื่อนส่ง ${delayedCount}` : ''}`}>
        <PhoneCard>
          {trip.rounds.map((r) => {
            const refused = r.state === 'PLANNED' ? blocked.find((b) => b.roundId === r.roundId) : null;
            const pill = stateOf(r);
            return (
              <div key={r.roundId} className={`flex flex-col gap-2 border-0 border-t border-solid border-border-subtle px-4 py-3 first:border-t-0 ${r.state === 'DELAYED' ? 'bg-surface-subtle' : ''}`}>
                <div className="flex items-start gap-2">
                  <RoundText round={r} />
                  {pill ? <PhonePill tone={PILL_TONE[pill.tone] ?? pill.tone}>{pill.text}</PhonePill> : null}
                </div>
                {refused ? <p role="alert" className="m-0 text-sm text-danger">ยังส่งไม่ได้: {refused.reason}</p> : null}
                <StopDetail round={r}>
                  {open && r.state === 'PLANNED' ? <Button type="button" variant="secondary" className="min-h-11 flex-1" disabled={busy} onClick={() => delay.mutate({ roundId: r.roundId, delayed: true })}>เลื่อนส่ง</Button> : null}
                </StopDetail>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {readOnly ? <span /> : <Button type="button" variant="text" className="min-h-11 px-0" onClick={() => onOpenOrder(r)}>ดูเอกสาร</Button>}
                  {open && r.state === 'DELAYED' ? <Button type="button" variant="text" className="min-h-11" disabled={busy} onClick={() => delay.mutate({ roundId: r.roundId, delayed: false })}>ยกเลิกการเลื่อน</Button> : null}
                </div>
              </div>
            );
          })}
        </PhoneCard>
      </PhoneSection>
      {trip.rounds.length ? <CopyButton text={stopsText(trip)} label="คัดลอกทุกจุดส่งไปส่ง LINE คนขับ" className={PHONE_BTN} /> : null}
      {open ? <Button type="button" variant="secondary" className={PHONE_BTN} disabled={busy} onClick={onEdit}>+ เพิ่มออเดอร์ที่รอจัดรอบส่ง</Button> : null}
      <p className="m-0 text-sm text-text-muted">ออเดอร์ที่เลื่อนส่งจะยังไม่บันทึกว่าส่งแล้ว และกลับไปอยู่ในรายการรอจัดรอบส่ง ฝ่ายขายจะได้รับแจ้ง</p>
      {open && !trip.rounds.some((r) => r.state === 'DELIVERED') ? (
        <Button type="button" variant="text" className="min-h-12 self-center text-danger" disabled={busy} onClick={() => setConfirm('cancel')}>ยกเลิกรอบส่งนี้</Button>
      ) : null}
      {open ? (
        <PhoneActionBar>
          {error ? <p role="alert" className="m-0 text-sm text-danger">{error}</p> : null}
          <Button type="button" variant="primary" className={PHONE_BTN} disabled={busy || !planned.length} onClick={() => setConfirm('deliver')}>
            {deliver.isPending ? 'กำลังบันทึก…' : `ส่งของแล้ว ${planned.length} ออเดอร์`}
          </Button>
          <small className="text-center text-sm text-text-muted">บันทึกส่งครบทุกออเดอร์ที่ไม่ได้เลื่อน · วันที่ส่ง {formatThaiDate(deliveredOn)}</small>
        </PhoneActionBar>
      ) : null}
    </div>
  );

  const dayLabel = tripDayLabel(trip, today);
  const deskBody = (
    <div ref={deskRef} className="mx-auto flex w-full max-w-[75rem] scroll-mt-4 flex-col gap-5" data-testid="trip-desk">
      <button type="button" className="min-h-9 cursor-pointer self-start border-0 bg-transparent p-0 font-[inherit] text-[0.8125rem] font-bold text-link" onClick={onClose}>
        <span aria-hidden="true">‹ </span>กลับไปงานคลัง
      </button>
      <header className="flex flex-wrap items-end justify-between gap-3" data-testid="trip-desk-header">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="m-0">รอบส่ง {dowDate(trip.deliveryDate)}</h1>
          <p className="m-0 flex flex-wrap items-center gap-2 text-sm text-text-muted">
            {trip.route} · {trip.rounds.length} จุดส่ง
            <PhonePill tone={dayLabel === 'ส่งแล้ว' ? 'ok' : dayLabel === 'ค้างส่ง' ? 'bad' : 'info'}>{dayLabel}</PhonePill>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <NameModeSwitch segmented />
          {trip.rounds.length ? <CopyButton text={stopsText(trip)} label="คัดลอกทุกจุดส่งไปส่ง LINE คนขับ" className="min-h-10" /> : null}
          {open ? <Button type="button" variant="secondary" className="min-h-10" disabled={busy} onClick={onEdit}>แก้ไขรอบส่ง</Button> : null}
          {open ? (
            <Button type="button" variant="primary" className="min-h-10" disabled={busy || !planned.length} onClick={() => setConfirm('deliver')}>
              {deliver.isPending ? 'กำลังบันทึก…' : `ส่งของแล้ว ${planned.length} ออเดอร์`}
            </Button>
          ) : null}
        </div>
      </header>
      {error ? <p role="alert" className="m-0 text-sm text-danger">{error}</p> : null}
      {[trip.timeSlot, trip.vehicle, trip.note].some(Boolean) ? (
        <section aria-label="รายละเอียดรอบส่ง" className="flex flex-wrap gap-x-8 gap-y-2 rounded-md border border-border bg-surface px-5 py-3.5 text-sm">
          {[['ช่วงเวลา', trip.timeSlot], ['รถและคนขับ', trip.vehicle], ['หมายเหตุ', trip.note]].filter(([, v]) => v).map(([k, v]) => (
            <div key={k}><span className="mr-2 text-text-muted">{k}</span><b>{v}</b></div>
          ))}
        </section>
      ) : null}
      {results.length ? (
        <p role="status" className="m-0 rounded-md border border-border bg-surface-subtle px-3 py-2 text-sm">
          บันทึกส่งของแล้ว {delivered} ออเดอร์{blocked.length ? ` · ยังบันทึกไม่ได้ ${blocked.length} ออเดอร์` : ''}
        </p>
      ) : null}
      <section className="overflow-hidden rounded-md border border-border bg-surface" aria-labelledby="trip-stops-title">
        <h2 id="trip-stops-title" className="m-0 flex items-baseline justify-between gap-2 px-4 pt-3.5 pb-2 text-sm font-bold text-text-secondary">
          จุดส่งในรอบนี้ <span className="font-normal text-text-muted">เรียงตามลำดับส่ง</span>
        </h2>
        <table className="w-full border-collapse text-sm" aria-label="จุดส่งในรอบนี้">
          <thead>
            <tr>
              <th scope="col" className={TH}>#</th>
              <th scope="col" className={TH}>ออกใบกำกับในนาม / โครงการ</th>
              <th scope="col" className={TH}>ส่งของที่</th>
              <th scope="col" className={TH}>ติดต่อ</th>
              <th scope="col" className={TH}><span className="sr-only">การทำงาน</span></th>
            </tr>
          </thead>
          <tbody>
            {trip.rounds.map((r, i) => (
              <StopRow key={r.roundId} index={i} round={r} open={open} busy={busy} readOnly={readOnly}
                refused={r.state === 'PLANNED' ? blocked.find((b) => b.roundId === r.roundId) : null}
                onDelay={(round, delayed) => delay.mutate({ roundId: round.roundId, delayed })} onOpenOrder={onOpenOrder} />
            ))}
          </tbody>
        </table>
        <div className="flex flex-wrap items-center justify-between gap-3 border-0 border-t border-solid border-border-subtle px-4 py-2.5 text-sm">
          <span className="text-text-muted">ออเดอร์ที่เลื่อนส่งกลับไปรอจัดรอบส่ง และฝ่ายขายได้รับแจ้ง</span>
          <span className="flex gap-2">
            {open && !trip.rounds.some((r) => r.state === 'DELIVERED') ? (
              <Button type="button" variant="text" className="min-h-10 text-danger" disabled={busy} onClick={() => setConfirm('cancel')}>ยกเลิกรอบส่งนี้</Button>
            ) : null}
            {open ? <Button type="button" variant="text" className="min-h-10" disabled={busy} onClick={onEdit}>เพิ่มออเดอร์ที่รอจัดรอบส่ง</Button> : null}
          </span>
        </div>
      </section>
    </div>
  );

  return (
    <>
      {asPage ? pageBody : desk ? deskBody : <Modal
        title={`รอบส่ง ${formatThaiDate(trip.deliveryDate)}`}
        subtitle={`${trip.route} · ${tripDayLabel(trip, today)}`}
        onClose={onClose}
        testId="trip-sheet"
        footer={open ? (
          <div className="flex w-full flex-col gap-1">
            {error ? <p role="alert" className="m-0 text-sm text-danger">{error}</p> : null}
            <Button type="button" variant="primary" className="w-full" disabled={busy || !planned.length} onClick={() => setConfirm('deliver')}>
              {deliver.isPending ? 'กำลังบันทึก…' : `ส่งของแล้ว ${planned.length} ออเดอร์`}
            </Button>
            <div className="flex justify-between gap-2">
              <Button type="button" variant="text" className="min-h-12" disabled={busy} onClick={onEdit}>แก้ไขรอบส่ง</Button>
              {!trip.rounds.some((r) => r.state === 'DELIVERED') ? (
                <Button type="button" variant="text" className="min-h-12 text-danger" disabled={busy} onClick={() => setConfirm('cancel')}>ยกเลิกรอบส่งนี้</Button>
              ) : null}
            </div>
          </div>
        ) : null}
      >
        <div className="flex flex-col gap-3">
          {[trip.timeSlot, trip.vehicle, trip.note].some(Boolean) ? (
            <p className="m-0 text-sm text-text-secondary">{[trip.timeSlot, trip.vehicle, trip.note].filter(Boolean).join(' · ')}</p>
          ) : null}
          {results.length ? (
            <p role="status" className="m-0 rounded-md border border-border bg-surface-subtle px-3 py-2 text-sm">
              บันทึกส่งของแล้ว {delivered} ออเดอร์{blocked.length ? ` · ยังบันทึกไม่ได้ ${blocked.length} ออเดอร์` : ''}
            </p>
          ) : null}
          <ul className="m-0 list-none divide-y divide-border-subtle overflow-hidden rounded-md border border-border p-0">
            {trip.rounds.map((r) => {
              const refused = r.state === 'PLANNED' ? blocked.find((b) => b.roundId === r.roundId) : null;
              return (
                <li key={r.roundId} className={`flex flex-col gap-2 px-3 py-2 ${r.state === 'DELAYED' ? 'bg-surface-subtle' : ''}`}>
                  <div className="flex items-start gap-2">
                    <RoundText round={r} />
                    {r.state === 'DELIVERED' ? <span className="shrink-0 rounded-full bg-success-bg px-2 py-0.5 text-xs font-bold text-success-dark">ส่งแล้ว</span> : null}
                    {r.state === 'DELAYED' ? <span className="shrink-0 rounded-full bg-warning-bg px-2 py-0.5 text-xs font-bold text-warning-dark">เลื่อนส่ง</span> : null}
                  </div>
                  {refused ? <p role="alert" className="m-0 text-sm text-danger">ยังส่งไม่ได้: {refused.reason}</p> : null}
                  <StopDetail round={r} />
                  <div className="flex justify-between gap-2">
                    {readOnly ? <span /> : <Button type="button" variant="text" className="min-h-11" onClick={() => onOpenOrder(r)}>ดูเอกสาร</Button>}
                    {open && r.state === 'PLANNED' ? (
                      <Button type="button" variant="secondary" disabled={busy} onClick={() => delay.mutate({ roundId: r.roundId, delayed: true })}>เลื่อนส่ง</Button>
                    ) : null}
                    {open && r.state === 'DELAYED' ? (
                      <Button type="button" variant="text" className="min-h-11" disabled={busy} onClick={() => delay.mutate({ roundId: r.roundId, delayed: false })}>ยกเลิกการเลื่อน</Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
          {trip.rounds.length ? <CopyButton text={stopsText(trip)} label="คัดลอกทุกจุดส่งไปส่ง LINE คนขับ" className="w-full" /> : null}
        </div>
      </Modal>}
      {confirm === 'deliver' ? (
        <ConfirmDialog
          open
          title={`ส่งของแล้ว ${planned.length} ออเดอร์`}
          message={`ระบบจะบันทึกส่งครบทุกออเดอร์ที่ไม่ได้เลื่อน วันที่ส่ง ${formatThaiDate(deliveredOn)}`}
          confirmLabel="ยืนยันส่งของแล้ว"
          busy={deliver.isPending}
          onConfirm={() => deliver.mutate()}
          onCancel={() => setConfirm(null)}
        />
      ) : null}
      {confirm === 'cancel' ? (
        <ConfirmDialog
          open
          title="ยกเลิกรอบส่งนี้"
          message="ออเดอร์จะกลับไปรอจัดรอบส่ง และฝ่ายขายจะได้รับแจ้ง"
          confirmLabel="ยกเลิกรอบส่ง"
          busy={cancel.isPending}
          onConfirm={() => cancel.mutate()}
          onCancel={() => setConfirm(null)}
        />
      ) : null}
    </>
  );
}
