/* Tokens only. One ใบรับคืนสินค้า (spec 0032, board DD13 1): what came back, what went into stock, the files, and ยกเลิก for the warehouse manager. */
import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { DeskCrumb, DeskHead, DeskPanel, deskCols, deskFoot, deskPage, deskTable } from '../../components/common/desk.jsx';
import { PageStack } from '../../components/common/Layout.jsx';
import { PhoneCard, PhoneSection, PhoneStack } from '../../components/common/phone.jsx';
import { Skeleton } from '../../components/common/Skeleton.jsx';
import { StatePanel } from '../../components/common/StatePanel.jsx';
import { PhoneHeader } from '../../components/layout/PhoneShell.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { cn } from '../../utils/cn.js';
import { formatThaiDate } from '../../utils/format.js';
import { returnSource } from '../warehouse/GoodsLoans.jsx';
import {
  dayOf, FileButton, itemName, joined, MIN_REASON, PaperDialog, PaperHistory, qtyText, ReasonField, SavedWarnings, signed, StateTag, Stats, StockAlert, sumQty,
  useRefreshPapers,
} from '../warehouse/paperParts.jsx';
import { paperBack } from './GoodsLoanPage.jsx';

/** The pieces that moved the stock: good ones of models the ledger counts. */
const intoStock = (r) => sumQty(r.lines.filter((l) => l.stockModelId).map((l) => l.qtyGood));

/** The models that go below zero when the paper is cancelled. A paper with no loan may name a model on more than one line. */
export function shortOnCancel(paper) {
  const models = new Map();
  for (const l of paper.lines) {
    if (l.stockModelId && l.qtyGood > 0) models.set(l.stockModelId, { ...l, qtyGood: sumQty([models.get(l.stockModelId)?.qtyGood, l.qtyGood]) });
  }
  return [...models.values()].filter((l) => l.qtyAtPlace != null && l.qtyAtPlace < l.qtyGood);
}

function Cancel({ paper, onDone, onClose }) {
  const [reason, setReason] = useState('');
  const action = useMutation({ mutationFn: () => api.goodsReturns.cancel(paper.id, reason.trim()), onSuccess: onDone });
  const pieces = intoStock(paper);
  const short = shortOnCancel(paper);
  const loan = useQuery({ queryKey: queryKeys.goodsLoan(paper.loanId ?? 0), queryFn: () => api.goodsLoans.get(paper.loanId).then((r) => r.goodsLoan), enabled: paper.loanId != null }).data;
  return (
    <PaperDialog danger title="ยกเลิกใบรับคืนสินค้า" sub={joined(paper.docNumber, returnSource(paper))} confirm="ยืนยันยกเลิกใบรับคืน" dismiss="ไม่ยกเลิก" action={action} onClose={onClose} ready={reason.trim().length >= MIN_REASON}
      items={[
        pieces > 0 ? `ตัด Stock ปัจจุบัน ${qtyText(pieces)} แผ่น ออกจาก${paper.placeName}` : 'Stock ไม่เปลี่ยน',
        paper.loanId ? `ใบยืม ${paper.loanNumber} กลับมาค้างคืน ${qtyText(sumQty([paper.qtyGood, paper.qtyDamaged]))} แผ่น` : null,
        loan?.state === 'WRITTEN_OFF' ? `เปิดยอดที่ปิดไว้กลับมาด้วย ${qtyText(loan.qtyClosed)} แผ่น` : null,
        `ใบยังเปิดดูได้ มีคำว่า ยกเลิก กำกับ เลข ${paper.docNumber} ไม่ถูกนำไปใช้ซ้ำ`,
      ]}>
      <ReasonField label="เหตุผลที่ยกเลิก" value={reason} onChange={setReason} />
      {short.length ? (
        <StockAlert>
          {short.map((l) => <span key={l.stockModelId}>{itemName(l)} ใน{paper.placeName} เหลือ {qtyText(l.qtyAtPlace)} แผ่น ต้องตัดออก {qtyText(l.qtyGood)} แผ่น</span>)}
          <span>ยังยกเลิกได้ ระบบเตือนและขึ้น ยอดติดลบ ที่รุ่นนั้น</span>
        </StockAlert>
      ) : null}
    </PaperDialog>
  );
}

export function GoodsReturnPage({ user }) {
  const { id } = useParams();
  const { state } = useLocation();
  const phone = useIsMobile();
  const refresh = useRefreshPapers();
  const [cancelling, setCancelling] = useState(false);
  const [saved, setSaved] = useState(null); // the warnings of a cancel made here
  const query = useQuery({ queryKey: queryKeys.goodsReturn(id), queryFn: () => api.goodsReturns.get(id).then((r) => r.goodsReturn), retry: false, refetchOnMount: 'always' });
  const back = paperBack(user, state, 'GT');
  if (query.isLoading) return <PageStack><Skeleton height={240} /></PageStack>;
  if (!query.data) {
    const status = query.error?.status;
    return (
      <PageStack>
        <StatePanel title={status === 404 ? 'ไม่พบใบรับคืนสินค้านี้' : status === 403 ? 'ไม่มีสิทธิ์ดูใบรับคืนสินค้านี้' : 'โหลดใบรับคืนสินค้าไม่สำเร็จ'} description={<Link to={back} className="text-link">กลับไปหน้า ส่งของออก</Link>}
          action={status && status < 500 ? null : <Button type="button" variant="secondary" onClick={() => query.refetch()}>ลองอีกครั้ง</Button>} />
      </PageStack>
    );
  }
  const paper = query.data;
  const cancelled = paper.status === 'CANCELLED';
  const canCancel = Boolean(user.canPlanDeliveries) && !cancelled;
  const pieces = intoStock(paper);
  const tag = <StateTag phone={phone} tone={cancelled ? 'bad' : 'ok'}>{cancelled ? 'ยกเลิก' : 'ออกแล้ว'}</StateTag>;
  const loanLink = paper.loanId ? <Link to={`/shipping/loans/${paper.loanId}`} state={{ back, backLabel: 'ส่งของออก' }} className="font-mono text-link no-underline hover:underline">{paper.loanNumber}</Link> : null;
  const from = <>จาก {loanLink ? <>ใบยืม {loanLink}</> : returnSource(paper)} · {joined(paper.customerName, paper.ticketCode ? `งาน ${paper.ticketCode}` : null, `รับคืน ${formatThaiDate(paper.returnedOn)}`)}</>;
  const facts = joined(paper.returnedByName ? `ผู้ส่งคืน ${paper.returnedByName}` : null, paper.contactName ? `ผู้ติดต่อ ${paper.contactName}` : null);
  const stats = <Stats items={[['รับคืนทั้งหมด', qtyText(sumQty([paper.qtyGood, paper.qtyDamaged]))], ['เข้า Stock', qtyText(pieces)], ['ชำรุด ไม่เข้า Stock', qtyText(paper.qtyDamaged)], ...(phone ? [] : [['รับเข้าที่', paper.placeName]])]} />;
  const rows = [
    ...(cancelled ? [{ key: 'c', title: 'ยกเลิกใบรับคืน', date: dayOf(paper.cancelledAt), sub: joined(paper.cancelledByName, paper.cancelReason, pieces > 0 ? `${paper.placeName} ${signed(-pieces)}` : null) }] : []),
    { key: 'i', title: `ออกใบรับคืน ${qtyText(sumQty([paper.qtyGood, paper.qtyDamaged]))} แผ่น`, date: dayOf(paper.issuedAt), sub: joined(paper.issuedByName, pieces > 0 ? `${paper.placeName} ${signed(pieces)}` : null) },
  ];
  const btn = phone ? 'min-h-11' : undefined;
  const files = ['pdf', 'xlsx'].map((format) => <FileButton key={format} format={format} name={`ใบรับคืนสินค้า-${paper.docNumber}`} className={btn} load={(f) => api.goodsReturns.file(paper.id, f)} />);
  const cancel = canCancel ? <Button type="button" variant={phone ? 'text' : 'secondary'} className={cn(btn, 'text-danger-dark')} data-testid="return-cancel" onClick={() => setCancelling(true)}>ยกเลิกใบรับคืน</Button> : null;
  const note = joined(cancelled ? `ยกเลิกแล้ว · ${paper.cancelReason}` : null, paper.note ? `หมายเหตุ: ${paper.note}` : null);
  // The browser keeps the state over a reload, so only what is below zero now is said.
  const stillShort = state?.warnings?.filter((w) => paper.lines.some((l) => l.stockModelId === w.stockModelId && l.qtyAtPlace < 0));
  const warnings = saved ? <SavedWarnings warnings={saved} done="ยกเลิกใบรับคืนแล้ว" /> : cancelled ? null : <SavedWarnings warnings={stillShort} done="ออกใบรับคืนแล้ว" />;
  const dialog = cancelling ? <Cancel paper={paper} onClose={() => setCancelling(false)} onDone={async (r) => { setCancelling(false); setSaved(r.warnings); await refresh(); }} /> : null;

  if (phone) {
    return (
      <PhoneStack data-testid="return-page">
        <PhoneHeader title={<span className="font-mono">{paper.docNumber}</span>} back={{ to: back, label: 'กลับ' }} />
        {warnings}
        <div className="grid gap-1 px-1">
          <div className="flex items-start justify-between gap-2"><h1 className="m-0 min-w-0 text-xl font-bold [overflow-wrap:anywhere]">{paper.customerName || returnSource(paper)}</h1>{tag}</div>
          <small className="text-sm text-text-muted [overflow-wrap:anywhere]">{from}</small>
          <small className="text-sm text-text-muted">{joined(`รับเข้าที่${paper.placeName}`, facts)}</small>
        </div>
        {stats}
        <PhoneSection title="สินค้าที่รับคืน" meta="แผ่น">
          <PhoneCard>
            <ul className="m-0 list-none divide-y divide-border-subtle p-0">
              {paper.lines.map((l) => (
                <li key={l.lineNo} className="flex items-start justify-between gap-3 px-4 py-3">
                  <span className="grid min-w-0 gap-0.5 [overflow-wrap:anywhere]"><b className="text-lg">{itemName(l)}</b><small className="text-sm text-text-muted">{joined(l.itemCode ? l.description : null, l.reason)}</small></span>
                  <b className="flex-none">ดี {qtyText(l.qtyGood)}{l.qtyDamaged > 0 ? ` · ชำรุด ${qtyText(l.qtyDamaged)}` : ''}</b>
                </li>
              ))}
            </ul>
          </PhoneCard>
        </PhoneSection>
        <div className="grid grid-cols-2 gap-2">{files}</div>
        {cancel ? <div className="grid justify-items-center">{cancel}</div> : null}
        {note ? <p className="m-0 px-1 text-sm text-text-muted [overflow-wrap:anywhere]">{note}</p> : null}
        <PhoneSection title="ประวัติ"><PhoneCard><PaperHistory phone rows={rows} /></PhoneCard></PhoneSection>
        {dialog}
      </PhoneStack>
    );
  }
  const { th, td, num, small } = deskTable;
  return (
    <div className={deskPage} data-testid="return-page">
      <DeskCrumb items={[{ label: 'ส่งของออก', to: back }, { label: 'ใบรับคืนสินค้า' }]} />
      <DeskHead title={<span className="flex flex-wrap items-center gap-2.5"><span className="font-mono">{paper.docNumber}</span>{tag}</span>} sub={<>{from}{facts ? <span className="block">{facts}</span> : null}</>}>{files}</DeskHead>
      {warnings}
      {stats}
      <div className={deskCols}>
        <DeskPanel title="สินค้าที่รับคืน" meta="หน่วยเป็นแผ่น">
          <div className="overflow-x-auto">
            <table className={deskTable.table}>
              <thead><tr><th className={th}>รุ่น</th><th className={cn(th, num)}>สภาพดี</th><th className={cn(th, num)}>ชำรุด</th><th className={th}>เนื่องจาก</th></tr></thead>
              <tbody>
                {paper.lines.map((l) => (
                  <tr key={l.lineNo}>
                    <td className={cn(td, '[overflow-wrap:anywhere]')}><b className={cn(l.itemCode && 'font-mono')}>{itemName(l)}</b>{l.itemCode ? <small className={small}>{l.description}</small> : null}{l.stockModelId ? null : <small className={small}>พิมพ์เอง ไม่นับสต็อก</small>}</td>
                    <td className={cn(td, num)}><b>{qtyText(l.qtyGood)}</b></td><td className={cn(td, num)}><b>{qtyText(l.qtyDamaged)}</b></td><td className={cn(td, '[overflow-wrap:anywhere]')}>{l.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {note || cancel ? <div className={deskFoot}>{note ? <span className="mr-auto text-sm text-text-muted [overflow-wrap:anywhere]">{note}</span> : null}{cancel}</div> : null}
        </DeskPanel>
        <DeskPanel title="ประวัติ"><PaperHistory rows={rows} /></DeskPanel>
      </div>
      {dialog}
    </div>
  );
}
