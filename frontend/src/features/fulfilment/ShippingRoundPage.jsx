/* Tokens only. Spec 0015 S4, board RV6: one delivery round to the customer (/shipping/rounds/:rid). Three blocks: what sales asked
 * for, the history, the files. One read, the server's (GET /api/delivery-requests/{rid}/detail), which already leaves out the
 * invoice amount for the warehouse. Import's inbound round page (/fulfilment/rounds/:id) is a different page. */
import { useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { canAccessPath } from '../../app/permissions.js';
import { Button } from '../../components/common/Button.jsx';
import { DeskCrumb, DeskHead, DeskPanel, DeskTag, deskCols, deskStack, deskTable } from '../../components/common/desk.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { PageStack } from '../../components/common/Layout.jsx';
import { OverflowMenu } from '../../components/common/OverflowMenu.jsx';
import { PhoneCard, PhoneKv, PhonePill, PhoneSection, PhoneStack } from '../../components/common/phone.jsx';
import { Skeleton } from '../../components/common/Skeleton.jsx';
import { StatePanel } from '../../components/common/StatePanel.jsx';
import { PhoneActionBar, PhoneHeader } from '../../components/layout/PhoneShell.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { cn } from '../../utils/cn.js';
import { formatThaiDate, thaiMonths } from '../../utils/format.js';
import { ShipStatusSheet } from '../tickets/delivery/ShipStatusSheet.jsx';
import { roundShipLabel, shipStatusGroup, shipStatusLabel, UNSET_LABEL, useShipStatuses } from '../tickets/delivery/shipStatusCatalog.js';
import { fileSizeText, thaiDateTime, useFileOpener } from '../tickets/delivery/deliveryRound.js';
import { useProofChange } from '../tickets/delivery/ProofChange.jsx';
import { mapHref } from '../warehouse/tripText.jsx';

const PAYMENT = { PAID: ['จ่ายแล้ว', 'ok'], AFTER_DELIVERY: ['จ่ายหลังส่ง', 'neutral'], BILLING: ['วางบิล', 'neutral'] };
const FILE_NOTE = { INVOICE: 'ใบกำกับภาษี', DELIVERY_PROOF: 'หลักฐานส่งมอบ', DELIVERY_PROOF_REMOVED: 'หลักฐานส่งมอบเดิม · นำออกแล้ว', PAYMENT_PROOF: 'สลิป', SYSTEM_DOC: 'เอกสารจากระบบ' };
// Spec 0023 p6-p10: the trip steps and the proof changes, each with its own line of what changed (the event's text).
const EVENT_TITLE = {
  CANCEL: 'ยกเลิกคำขอส่งของ', DOC_CORRECTION: 'แก้ไขเอกสาร', TRIP_PLANNED: 'จัดรอบรถ', TRIP_DELAYED: 'เลื่อนส่ง', TRIP_EDITED: 'แก้ไขรอบรถ',
  TRIP_CANCELLED: 'ยกเลิกรอบรถ', PROOF_REPLACED: 'เปลี่ยนหลักฐานส่งมอบ', PROOF_REMOVED: 'นำหลักฐานส่งมอบออก',
};
const EVENT_TONE = { CANCEL: 'bad', TRIP_CANCELLED: 'bad', DOC_CORRECTION: 'warn', TRIP_DELAYED: 'warn', PROOF_REMOVED: 'warn', TRIP_PLANNED: 'ok' };
const DOT = { info: 'bg-info', ok: 'bg-success', warn: 'bg-warning', bad: 'bg-danger' };
const NOTE = 'เซลล์เจ้าของงานได้แจ้งเตือนทุกครั้งที่สถานะเปลี่ยน สินค้าชำรุด แก้ไขเอกสาร และยกเลิก ส่งอีเมลด้วย';
const ROW = 'flex min-h-14 items-center justify-between gap-3 border-0 border-t border-solid border-border-subtle px-4 py-2.5 first:border-t-0 desktop:px-5';

const shortDate = (iso) => { const m = /^\d{4}-(\d{2})-(\d{2})/.exec(iso ?? ''); return m ? `${Number(m[2])} ${thaiMonths[Number(m[1]) - 1]}` : ''; };
const shortStamp = (instant) => thaiDateTime(instant).replace(/ \d{4} /, ' ');
const money = (n) => Number(n).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qty = (l) => `${Number(l.coveredQty).toLocaleString('en-US', { maximumFractionDigits: 2 })} ${l.unit ?? ''}`.trim();

/** The history, oldest first: the round's own steps (asked, forwarded, invoiced) and the S2 events, merged by time. */
export function roundTimeline({ round, events, paymentState }) {
  const rows = [];
  if (round.sentAt) {
    rows.push({ at: round.sentAt, tone: 'info', title: 'ฝ่ายขายขอส่งของ', who: round.requestedByName,
      detail: [round.requestedDate ? `ขอให้ส่งวันที่ ${formatThaiDate(round.requestedDate)}` : null, PAYMENT[paymentState]?.[0]].filter(Boolean).join(' · ') });
  }
  if (round.forwardedAt) {
    rows.push({ at: round.forwardedAt, tone: 'info', title: 'ส่งต่อให้ออกใบกำกับ', who: round.forwardedByName,
      detail: round.plannedShipDate ? `คิวส่ง ${formatThaiDate(round.plannedShipDate)}` : null });
  }
  if (round.invoice?.invoicedAt) {
    rows.push({ at: round.invoice.invoicedAt, tone: 'ok', title: `ออกใบกำกับ ${round.invoice.number}`, who: round.invoice.invoicedByName });
  }
  for (const e of events ?? []) {
    const title = EVENT_TITLE[e.kind] ?? `ตั้งสถานะ: ${shipStatusLabel(e.shipStatus)}`;
    const tone = EVENT_TONE[e.kind] ?? (e.shipStatus === 'DAMAGED' || e.shipStatus === 'CANCELLED' ? 'bad' : e.shipStatus === 'DOC_CORRECTED' ? 'warn' : 'info');
    // A status, a correction or a cancel carries the person's reason; a trip or proof step carries what the server wrote.
    const said = ['STATUS_SET', 'CANCEL', 'DOC_CORRECTION'].includes(e.kind);
    rows.push({ at: e.at, tone, title, who: e.actorName, detail: e.reason ? (said ? `เหตุผล: ${e.reason}` : e.reason) : null });
  }
  return rows.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

function StatusTags({ data, Tag }) {
  const { round, paymentState } = data;
  const pay = PAYMENT[paymentState];
  const status = round.shipStatus;
  return (
    <>
      {status ? <Tag tone={status === 'CANCELLED' || status === 'DAMAGED' ? 'bad' : status === 'DOC_CORRECTED' ? 'warn' : shipStatusGroup(status) === 'DELIVERED' ? 'ok' : 'now'}>{shipStatusLabel(status)}</Tag>
        : roundShipLabel(round) !== UNSET_LABEL ? <Tag tone="ok">{roundShipLabel(round)}</Tag> : null}
      {round.correctionCount > 0 ? <Tag tone="neutral">แก้ไข {round.correctionCount} ครั้ง</Tag> : null}
      {pay ? <Tag tone={pay[1]}>{pay[0]}</Tag> : null}
    </>
  );
}
const PhoneTag = ({ tone, children }) => <PhonePill tone={tone === 'now' ? 'info' : tone}>{children}</PhonePill>;

const titleOf = ({ round, order }) => order.projectName || round.customerName || order.displayCode;
const subOf = ({ round, order }) => [round.invoice?.number ?? order.displayCode, `คำขอส่งของ ครั้งที่ ${round.roundNo}`,
  round.plannedShipDate ? `คิวส่ง ${formatThaiDate(round.plannedShipDate)}` : null].filter(Boolean).join(' · ');

function Files({ round, ticketId, canAttach, onAttach, attaching, error, phone, canChange = false }) {
  const [openFile, openError] = useFileOpener();
  const inputRef = useRef(null);
  const proofChange = useProofChange({ roundId: round.id, ticketId, disabled: attaching });
  const noProof = round.status === 'INVOICED' && !round.files.some((f) => f.kind === 'DELIVERY_PROOF');
  const title = cn('[overflow-wrap:anywhere]', phone ? 'text-lg' : 'text-md');
  const sub = (f) => [FILE_NOTE[f.kind] ?? null, f.uploadedAt ? shortStamp(f.uploadedAt).replace(/ \d{2}:\d{2}$/, '') : null, fileSizeText(f.fileSize)].filter(Boolean).join(' · ');
  return (
    <>
      <ul className="m-0 list-none p-0" data-testid="round-files">
        {round.files.map((f) => {
          const removed = f.kind === 'DELIVERY_PROOF_REMOVED';
          const proof = f.kind === 'DELIVERY_PROOF' && canChange;
          return (
            <li key={f.attachmentId} className={cn(ROW, removed && 'bg-surface-subtle')} data-testid={removed ? 'round-file-removed' : undefined}>
              <span className="grid min-w-0 gap-0.5"><b className={cn(title, removed && 'font-normal text-text-muted line-through')}>{f.fileName}</b><small className="text-text-muted">{sub(f)}</small></span>
              <span className="flex flex-none flex-wrap items-center justify-end gap-x-3 gap-y-1">
                {proof ? proofChange.menuFor(f) : null}
                <a href={api.attachments.fileUrl(f.attachmentId)} onClick={openFile(api.attachments.fileUrl(f.attachmentId), () => api.attachments.fileBlob(f.attachmentId))}
                  className="flex min-h-8 flex-none items-center font-bold text-link no-underline hover:underline" data-testid={`round-file-${f.attachmentId}`}>ดาวน์โหลด</a>
              </span>
            </li>
          );
        })}
        {noProof ? (
          <li className={ROW}>
            <span className="grid min-w-0 gap-0.5"><b className={title}>หลักฐานส่งมอบ</b><small className="text-text-muted">ยังไม่แนบ</small></span>
            {canAttach ? (
              <>
                <input ref={inputRef} type="file" className="sr-only" tabIndex={-1} aria-hidden="true" data-testid="round-proof-input"
                  onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) onAttach(file); }} />
                {phone
                  ? <button type="button" className="min-h-8 flex-none cursor-pointer border-0 bg-transparent p-0 text-lg font-bold text-link" disabled={attaching} onClick={() => inputRef.current?.click()}>แนบไฟล์</button>
                  : <Button type="button" variant="secondary" size="sm" disabled={attaching} onClick={() => inputRef.current?.click()}><Icon name="plus" size={14} />แนบไฟล์</Button>}
              </>
            ) : null}
          </li>
        ) : null}
        {!round.files.length && !noProof ? <li className="px-4 py-3 text-sm text-text-muted desktop:px-5">ยังไม่มีไฟล์</li> : null}
      </ul>
      {canChange ? proofChange.host : null}
      {error || proofChange.error || openError ? <p role="alert" className="m-0 px-4 pb-3 text-sm text-danger desktop:px-5">{error || proofChange.error || openError}</p> : null}
    </>
  );
}

function Timeline({ rows, phone }) {
  return (
    <ol className="m-0 list-none p-0" data-testid="round-history">
      {rows.map((r, i) => (
        <li key={`${r.at}-${i}`} className={cn(ROW, 'items-start justify-start')}>
          <i aria-hidden="true" className={cn('mt-[7px] size-2.5 flex-none rounded-full', DOT[r.tone])} />
          <div className="grid min-w-0 flex-1 gap-0.5">
            <div className="flex items-baseline justify-between gap-3">
              <b className={cn('[overflow-wrap:anywhere]', phone ? 'text-lg' : 'text-md')}>{r.title}</b>
              <small className="flex-none text-text-muted">{phone ? shortStamp(r.at) : [r.who, shortStamp(r.at)].filter(Boolean).join(' · ')}</small>
            </div>
            {phone ? <small className="text-sm text-text-muted">{[r.who, r.detail].filter(Boolean).join(' · ')}</small>
              : r.detail ? <small className="text-sm text-text-muted">{r.detail}</small> : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

function RequestBlock({ data, phone, noPrice }) {
  const { round } = data;
  const contacts = (round.deliveryContacts ?? []).filter((c) => c.name || c.phone);
  const place = round.deliveryAddress || null;
  const map = round.customerPickup ? null : mapHref(round);
  const mapLink = map ? (
    <a href={map} target="_blank" rel="noreferrer" className="inline-flex min-h-8 items-center gap-1 font-bold text-link no-underline hover:underline" data-testid="round-map">
      <Icon name="mapPin" size={14} />เปิด Google Maps
    </a>
  ) : null;
  const price = round.invoice?.total != null ? `฿${money(round.invoice.total)}` : null;
  const asked = [round.requestedByName, phone ? shortDate(round.sentAt) : round.sentAt ? formatThaiDate(round.sentAt) : null].filter(Boolean).join(' · ');
  if (phone) {
    return (
      <PhoneSection title="สิ่งที่ฝ่ายขายขอ" meta={noPrice ? 'ไม่แสดงราคาสินค้า' : undefined}>
        <PhoneCard className="grid gap-1.5 px-3.5 py-2">
          {round.customerName ? <PhoneKv label="ชื่อบนใบกำกับ">{round.customerName}</PhoneKv> : null}
          <PhoneKv label="ผู้ขอ">{asked || '—'}</PhoneKv>
          <PhoneKv label="ต้องการให้ส่ง">{round.requestedDate ? formatThaiDate(round.requestedDate) : '—'}</PhoneKv>
          {place ? <PhoneKv label="ส่งที่"><span className="whitespace-pre-line">{place}</span></PhoneKv> : null}
          {mapLink ? <div className="flex justify-end">{mapLink}</div> : null}
          {contacts.map((c, i) => (
            <div key={i} className="flex items-center justify-between gap-3 text-phone-md">
              <span className="text-text-muted">ผู้ติดต่อ</span>
              <span className="flex min-w-0 flex-wrap items-center justify-end gap-x-2">
                {c.name ? <b className="[overflow-wrap:anywhere]">{c.name}</b> : null}
                {c.phone ? <a className="flex min-h-8 items-center font-bold text-link no-underline" href={`tel:${c.phone.replace(/[^\d+]/g, '')}`}>โทร {c.phone}</a> : null}
              </span>
            </div>
          ))}
          {round.note ? <PhoneKv label="หมายเหตุจากฝ่ายขาย"><span className="whitespace-pre-line [overflow-wrap:anywhere]" data-testid="round-note">{round.note}</span></PhoneKv> : null}
          {price ? <PhoneKv label="ยอดใบกำกับ">{price}</PhoneKv> : null}
        </PhoneCard>
        <PhoneCard>
          <ul className="m-0 list-none p-0" data-testid="round-lines">
            {round.lines.map((l) => (
              <li key={l.itemId} className="flex min-h-12 items-center justify-between gap-3 border-0 border-t border-solid border-border-subtle px-3.5 py-2 first:border-t-0">
                <b className="text-md [overflow-wrap:anywhere]">{l.description}</b><b className="flex-none text-md tabular-nums">{qty(l)}</b>
              </li>
            ))}
          </ul>
        </PhoneCard>
      </PhoneSection>
    );
  }
  const kv = (label, value, wide) => (value ? (
    <div className={cn('grid min-w-0 content-start gap-0.5', wide && 'col-span-2')}><span className="text-xs text-text-muted">{label}</span><b className="text-md [overflow-wrap:anywhere]">{value}</b></div>
  ) : null);
  return (
    <DeskPanel title="สิ่งที่ฝ่ายขายขอ" meta={noPrice ? 'ไม่แสดงราคาสินค้าสำหรับคลัง' : undefined}>
      <div className="grid gap-4 px-5 pb-[18px]">
        <div className="grid grid-cols-3 gap-x-6 gap-y-3.5">
          {kv('ชื่อบนใบกำกับ', round.customerName)}
          {kv('ผู้ขอ · วันที่ขอ', asked)}
          {kv('ต้องการให้ส่ง', round.requestedDate ? formatThaiDate(round.requestedDate) : null)}
          {kv('ส่งที่', place ? <span className="whitespace-pre-line">{place}</span> : null, true)}
          {mapLink ? <div className="col-span-3">{mapLink}</div> : null}
          {kv('ผู้ติดต่อ', contacts.map((c) => [c.name, c.phone].filter(Boolean).join(' ')).join(' · '))}
          {kv('ยอดใบกำกับ', price)}
          {round.note ? <div className="col-span-3 grid min-w-0 content-start gap-0.5"><span className="text-xs text-text-muted">หมายเหตุจากฝ่ายขาย</span><b className="whitespace-pre-line text-md [overflow-wrap:anywhere]" data-testid="round-note">{round.note}</b></div> : null}
        </div>
        <table className={cn(deskTable.table, 'overflow-hidden rounded-md border border-solid border-border')} data-testid="round-lines">
          <thead><tr><th className={deskTable.th}>รายการ</th><th className={cn(deskTable.th, 'text-right')}>จำนวน</th></tr></thead>
          <tbody>
            {round.lines.map((l) => (
              <tr key={l.itemId}><td className={deskTable.td}>{l.description}</td><td className={cn(deskTable.td, deskTable.num)}>{qty(l)}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </DeskPanel>
  );
}

/** Where the report tab lives for this person: the sales team reaches การขนส่ง at /my-orders. */
const backTo = (user) => (canAccessPath('/fulfilment', user) ? '/fulfilment?leg=report' : '/my-orders?leg=report');

export function ShippingRoundPage({ user }) {
  useShipStatuses();
  const { rid } = useParams();
  // Spec 0023 p2: opened from ส่งของออก, it goes back there (the list passes where it came from); else to the report.
  const { state } = useLocation();
  const phone = useIsMobile();
  const queryClient = useQueryClient();
  const [sheet, setSheet] = useState(null); // null | 'status' | 'cancel'
  const query = useQuery({ queryKey: queryKeys.roundDetail(rid), queryFn: () => api.deliveryRequests.detail(rid), enabled: !!rid, retry: false });
  const changed = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.roundDetail(rid) }),
    queryClient.invalidateQueries({ queryKey: queryKeys.deliveryTripsHome() }),
  ]);
  const attach = useMutation({
    mutationFn: (file) => api.deliveryRequests.addFile(Number(rid), file),
    onSuccess: () => Promise.all([changed(), queryClient.invalidateQueries({ queryKey: ['delivery-rounds'] })]),
  });
  const fromList = typeof state?.back === 'string' && state.back.startsWith('/') ? state : null;
  const back = fromList?.back ?? backTo(user);
  const backLabel = fromList?.backLabel ?? 'การขนส่ง';
  const data = query.data;

  if (query.isLoading) return <PageStack><Skeleton height={240} /></PageStack>;
  if (query.isError || !data) {
    const status = query.error?.status;
    return (
      <PageStack>
        <StatePanel title={status === 404 ? 'ไม่พบคำขอนี้' : status === 403 ? 'ไม่มีสิทธิ์ดูคำขอนี้' : 'โหลดคำขอส่งของไม่สำเร็จ'}
          description={<Link to={back} className="text-link">กลับไปหน้า การขนส่ง</Link>}
          action={status ? null : <Button type="button" variant="secondary" onClick={() => query.refetch()}>ลองอีกครั้ง</Button>} />
      </PageStack>
    );
  }
  const { round } = data;
  const rows = roundTimeline(data);
  const noPrice = user.role === 'warehouse'; // the warehouse reads the invoice total and no other money
  const sheetNode = sheet ? (
    <ShipStatusSheet round={round} ticketId={data.order.ticketId} place={titleOf(data)} initialStatus={sheet === 'cancel' ? 'CANCELLED' : null} onClose={() => setSheet(null)} />
  ) : null;
  const files = (
    <Files round={round} ticketId={data.order.ticketId} canAttach={data.canAttachProof} onAttach={(f) => { attach.reset(); attach.mutate(f); }}
      attaching={attach.isPending} error={attach.error?.message} phone={phone} canChange={Boolean(data.canChangeProof)} />
  );

  if (phone) {
    return (
      <PhoneStack data-testid="round-page">
        <PhoneHeader title="คำขอส่งของ" back={{ to: back, label: backLabel }}
          action={round.canCancelShip ? <OverflowMenu items={[{ key: 'cancel', label: 'ยกเลิกคำขอส่งของ', icon: 'close', onSelect: () => setSheet('cancel') }]} /> : null} />
        <div className="grid gap-1.5 px-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="m-0 text-xl font-bold [overflow-wrap:anywhere]">{titleOf(data)}</h1>
            <StatusTags data={data} Tag={PhoneTag} />
          </div>
          <small className="text-sm text-text-muted">{subOf(data)}</small>
        </div>
        <RequestBlock data={data} phone noPrice={noPrice} />
        <PhoneSection title="ไฟล์ของคำขอนี้"><PhoneCard>{files}</PhoneCard></PhoneSection>
        <PhoneSection title="ประวัติการแก้ไข" meta="เก็บทุกครั้ง ไม่ลบ"><PhoneCard><Timeline rows={rows} phone /></PhoneCard></PhoneSection>
        <p className="m-0 px-1 text-sm text-text-muted">{NOTE}</p>
        {round.canSetShipStatus ? (
          <PhoneActionBar>
            {round.canCancelShip ? <p className="m-0 text-center text-sm text-text-muted">ยกเลิกคำขอส่งของอยู่ในเมนู ⋯ เฉพาะคลัง</p> : null}
            <Button type="button" className="min-h-12 w-full" data-testid="round-status-edit" onClick={() => setSheet('status')}>เปลี่ยนสถานะ</Button>
          </PhoneActionBar>
        ) : null}
        {sheetNode}
      </PhoneStack>
    );
  }
  return (
    <div className="grid min-w-0 max-w-page gap-[18px] text-md leading-[1.45]" data-testid="round-page">
      <DeskCrumb items={[{ label: 'การขนส่ง', to: back }, { label: fromList ? backLabel : 'รายงานขนส่ง', to: back }, { label: round.invoice?.number ?? data.order.displayCode }]} />
      <DeskHead
        title={<span className="flex flex-wrap items-center gap-2.5">{titleOf(data)}<span className="flex flex-wrap items-center gap-2"><StatusTags data={data} Tag={DeskTag} /></span></span>}
        sub={subOf(data)}
      >
        {round.canSetShipStatus ? <Button type="button" variant="secondary" data-testid="round-status-edit" onClick={() => setSheet('status')}>เปลี่ยนสถานะ</Button> : null}
        {round.canCancelShip ? <Button type="button" variant="danger" data-testid="round-cancel" onClick={() => setSheet('cancel')}>ยกเลิกคำขอส่งของ</Button> : null}
      </DeskHead>
      <div className={deskCols}>
        <div className={deskStack}>
          <RequestBlock data={data} phone={false} noPrice={noPrice} />
          <DeskPanel title="ประวัติการแก้ไข" meta="เก่าสุดก่อน · เก็บทุกครั้ง ไม่ลบ"><Timeline rows={rows} phone={false} /></DeskPanel>
        </div>
        <div className={deskStack}>
          <DeskPanel title="ไฟล์ของคำขอนี้">{files}</DeskPanel>
          <div className="flex gap-2.5 rounded-md border border-solid border-border bg-surface-muted px-3.5 py-3 text-sm text-text-secondary"><Icon name="bell" size={16} className="mt-0.5 flex-none" />{NOTE}</div>
        </div>
      </div>
      {sheetNode}
    </div>
  );
}
