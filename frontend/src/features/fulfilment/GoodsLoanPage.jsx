/* Tokens only. One ใบยืมสินค้า (spec 0032, boards DD8 5-6 and DD13 2-3): what went out, came back, was closed and is still out, its history,
 * the files, and for the warehouse manager รับคืน, ต่อเวลา, ปิดยอด, เปิดยอดกลับ and ยกเลิก. */
import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { canAccessPath } from '../../app/permissions.js';
import { Button } from '../../components/common/Button.jsx';
import { DeskCrumb, DeskHead, DeskPanel, deskCols, deskFoot, deskPage, deskStack, deskTable } from '../../components/common/desk.jsx';
import { PageStack } from '../../components/common/Layout.jsx';
import { PhoneCard, PhoneSection, PhoneStack } from '../../components/common/phone.jsx';
import { Skeleton } from '../../components/common/Skeleton.jsx';
import { StatePanel } from '../../components/common/StatePanel.jsx';
import { ThaiDateInput } from '../../components/common/ThaiDateInput.jsx';
import { PhoneActionBar, PhoneHeader } from '../../components/layout/PhoneShell.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { cn } from '../../utils/cn.js';
import { addDaysIso, bangkokTodayIso, formatThaiDate } from '../../utils/format.js';
import { dueState, isOpenLoan } from '../warehouse/GoodsLoans.jsx';
import { GoodsReturnForm } from '../warehouse/GoodsReturnForm.jsx';
import {
  Choice, dayOf, FIELD, Field, FileButton, holderOf, itemName, joined, MIN_REASON, PaperDialog, PaperHistory, qtyText, ReasonField, SavedWarnings, shortDay,
  signed, StateTag, Stats, StockAlert, sumQty, useRefreshPapers,
} from '../warehouse/paperParts.jsx';

const EXTEND_DAYS = 7;
const WHY_NOT = [['LOST', 'หาย'], ['BOUGHT', 'ลูกค้าซื้อไว้'], ['OTHER', 'อื่น ๆ']];
const WHY_LABEL = Object.fromEntries(WHY_NOT);
const longEnough = (text) => text.trim().length >= MIN_REASON;
/** The list this page goes back to, or the reader's own list when the address was opened directly. */
export const paperBack = (user, state, type) => (typeof state?.back === 'string' && state.back.startsWith('/') ? state.back : `${canAccessPath('/fulfilment', user) ? '/fulfilment' : '/my-orders'}?leg=out&type=${type}`);

const TITLES = {
  ISSUED: (h) => `ออกใบยืม ${qtyText(h.qty)} แผ่น`,
  RETURNED: (h) => `รับคืน ${qtyText(h.qty)} แผ่น`,
  EXTENDED: (h) => `ต่อเวลา ${shortDay(h.oldDueOn)} เป็น ${shortDay(h.newDueOn)}`,
  WRITTEN_OFF: (h) => `ปิดยอด ${qtyText(h.qty)} แผ่น · ${WHY_LABEL[h.writeOffKind]}`,
  REOPENED: (h) => `เปิดยอดกลับ ${qtyText(h.qty)} แผ่น`,
  RETURN_CANCELLED: (h) => `ยกเลิกใบรับคืน ${qtyText(h.qty)} แผ่น`,
  CANCELLED: () => 'ยกเลิกใบยืม',
};
const historyRows = (loan, state) => loan.history.map((h, i) => ({
  key: `${h.kind}-${h.at}-${i}`,
  title: TITLES[h.kind]?.(h) ?? h.kind,
  date: dayOf(h.at),
  sub: (
    <>
      {h.returnId ? <><Link to={`/shipping/returns/${h.returnId}`} state={state} className="font-mono text-link no-underline hover:underline">{h.returnNumber}</Link> · </> : null}
      {joined(h.actorName, h.reason, h.stockDelta ? `${h.placeName} ${signed(h.stockDelta)}` : null)}
    </>
  ),
}));

function Extend({ loan, onDone, onClose }) {
  const max = addDaysIso(bangkokTodayIso(), EXTEND_DAYS);
  const can = max > loan.dueOn;
  const [dueOn, setDueOn] = useState(can ? max : '');
  const [reason, setReason] = useState('');
  const action = useMutation({ mutationFn: () => api.goodsLoans.extend(loan.id, { dueOn, reason: reason.trim() }), onSuccess: onDone });
  return (
    <PaperDialog title="ต่อเวลายืม" sub={`${loan.docNumber} · ค้างคืน ${qtyText(loan.qtyOut)} แผ่น`} confirm="ต่อเวลายืม" action={action} onClose={onClose} ready={can && dueOn > loan.dueOn && dueOn <= max && longEnough(reason)}
      items={[
        dueOn ? `เปลี่ยนกำหนดคืนจาก ${formatThaiDate(loan.dueOn)} เป็น ${formatThaiDate(dueOn)}` : null,
        loan.state === 'OVERDUE' ? 'ออกจาก เกินกำหนดคืน ยังอยู่ใน ยืมอยู่' : 'ยังอยู่ใน ยืมอยู่',
        'เก็บกำหนดเดิม เหตุผล และชื่อคนต่อไว้ในประวัติ', 'Stock ไม่เปลี่ยน',
      ]}>
      {can ? null : <StockAlert testId="extend-full">กำหนดคืนเป็น {formatThaiDate(loan.dueOn)} อยู่แล้ว ต่อได้ไม่เกิน {EXTEND_DAYS} วันนับจากวันนี้</StockAlert>}
      <Field label="กำหนดคืนใหม่" hint={`ครั้งละไม่เกิน ${EXTEND_DAYS} วันนับจากวันนี้`}><ThaiDateInput className={FIELD} aria-label="กำหนดคืนใหม่" disabled={!can} value={dueOn} min={addDaysIso(loan.dueOn, 1)} max={max} onChange={(e) => setDueOn(e.target.value)} /></Field>
      <ReasonField label="เหตุผล" value={reason} onChange={setReason} />
    </PaperDialog>
  );
}

function WriteOff({ loan, onDone, onClose }) {
  const [kind, setKind] = useState('LOST');
  const [reason, setReason] = useState('');
  const action = useMutation({ mutationFn: () => api.goodsLoans.writeOff(loan.id, { kind, reason: reason.trim(), expectedOut: loan.qtyOut }), onSuccess: onDone });
  return (
    <PaperDialog title="ปิดยอดที่ไม่ได้คืน" sub={`${loan.docNumber} · ค้างคืน ${qtyText(loan.qtyOut)} แผ่น`} confirm={`ปิดยอด ${qtyText(loan.qtyOut)} แผ่น`} action={action} onClose={onClose} ready={longEnough(reason)}
      items={[`ปิดยอดค้าง ${qtyText(loan.qtyOut)} แผ่น ใบยืมนี้จบ`, 'Stock ไม่บวกกลับ เพราะตัดไปแล้วตอนยืม', 'เก็บเหตุผลไว้ในประวัติของใบยืม']}>
      <Choice label="ทำไมไม่ได้คืน" items={WHY_NOT} value={kind} onChange={setKind} />
      <ReasonField label="รายละเอียด" value={reason} onChange={setReason} />
    </PaperDialog>
  );
}

function Reopen({ loan, onDone, onClose }) {
  const [reason, setReason] = useState('');
  const action = useMutation({ mutationFn: () => api.goodsLoans.undoWriteOff(loan.id, reason.trim()), onSuccess: onDone });
  const late = loan.dueOn < bangkokTodayIso();
  return (
    <PaperDialog title="เปิดยอดกลับ" sub={`${loan.docNumber} · ปิดยอดไว้ ${qtyText(loan.qtyClosed)} แผ่น`} confirm={`เปิดยอดกลับ ${qtyText(loan.qtyClosed)} แผ่น`} action={action} onClose={onClose} ready={longEnough(reason)}
      items={[`ใบยืมกลับมาค้างคืน ${qtyText(loan.qtyClosed)} แผ่น แสดงใน ยืมอยู่${late ? ' และ เกินกำหนดคืน' : ''}`, 'Stock ไม่เปลี่ยน จนกว่าจะออกใบรับคืน', 'เก็บเหตุผลและชื่อคนเปิดไว้ในประวัติ']}>
      <ReasonField label="เหตุผล" value={reason} onChange={setReason} />
    </PaperDialog>
  );
}

function Cancel({ loan, onDone, onClose }) {
  const [reason, setReason] = useState('');
  const action = useMutation({ mutationFn: () => api.goodsLoans.cancel(loan.id, reason.trim()), onSuccess: onDone });
  const stocked = sumQty(loan.lines.filter((l) => l.stockModelId).map((l) => l.qtyLent));
  return (
    <PaperDialog danger title="ยกเลิกใบยืมสินค้า" sub={`${loan.docNumber} · ${holderOf(loan)}`} confirm="ยืนยันยกเลิกใบยืม" dismiss="ไม่ยกเลิก" action={action} onClose={onClose} ready={longEnough(reason)}
      items={[stocked > 0 ? `บวก Stock ปัจจุบันกลับ ${qtyText(stocked)} แผ่น ที่${loan.placeName}` : 'Stock ไม่เปลี่ยน', 'ใบยังเปิดดูได้ มีคำว่า ยกเลิก กำกับ', `เลข ${loan.docNumber} ไม่ถูกนำไปใช้ซ้ำ`]}>
      <ReasonField label="เหตุผลที่ยกเลิก" value={reason} onChange={setReason} />
    </PaperDialog>
  );
}

const DIALOGS = { extend: Extend, writeOff: WriteOff, reopen: Reopen, cancel: Cancel };

function Lines({ loan }) {
  const { th, td, num, small } = deskTable;
  const closed = loan.qtyClosed > 0;
  return (
    <div className="overflow-x-auto">
      <table className={deskTable.table} data-testid="loan-lines">
        <thead><tr><th className={th}>รุ่น</th><th className={cn(th, num)}>ยืมไป</th><th className={cn(th, num)}>คืนแล้ว</th>{closed ? <th className={cn(th, num)}>ปิดยอด</th> : null}<th className={cn(th, num)}>ค้างคืน</th></tr></thead>
        <tbody>
          {loan.lines.map((l) => (
            <tr key={l.id}>
              <td className={cn(td, '[overflow-wrap:anywhere]')}><b className={cn(l.itemCode && 'font-mono')}>{itemName(l)}</b>{l.itemCode ? <small className={small}>{l.description}</small> : null}{l.stockModelId ? null : <small className={small}>พิมพ์เอง ไม่นับสต็อก</small>}</td>
              <td className={cn(td, num)}><b>{qtyText(l.qtyLent)}</b></td><td className={cn(td, num)}><b>{qtyText(l.qtyReturned)}</b></td>{closed ? <td className={cn(td, num)}><b>{qtyText(l.qtyClosed)}</b></td> : null}<td className={cn(td, num)}><b>{qtyText(l.qtyOut)}</b></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PhoneLines({ loan }) {
  return (
    <ul className="m-0 list-none divide-y divide-border-subtle p-0" data-testid="loan-lines">
      {loan.lines.map((l) => (
        <li key={l.id} className="flex items-start justify-between gap-3 px-4 py-3">
          <span className="grid min-w-0 gap-0.5 [overflow-wrap:anywhere]"><b className="text-lg">{itemName(l)}</b><small className="text-sm text-text-muted">{joined(l.itemCode ? l.description : null, `ยืม ${qtyText(l.qtyLent)} คืนแล้ว ${qtyText(l.qtyReturned)}${l.qtyClosed > 0 ? ` ปิดยอด ${qtyText(l.qtyClosed)}` : ''}`)}</small></span>
          <b className="flex-none text-lg">ค้าง {qtyText(l.qtyOut)}</b>
        </li>
      ))}
    </ul>
  );
}

export function GoodsLoanPage({ user }) {
  const { id } = useParams();
  const { state } = useLocation();
  const navigate = useNavigate();
  const phone = useIsMobile();
  const refresh = useRefreshPapers();
  const [dialog, setDialog] = useState(null); // a DIALOGS key or 'return'
  const query = useQuery({ queryKey: queryKeys.goodsLoan(id), queryFn: () => api.goodsLoans.get(id).then((r) => r.goodsLoan), retry: false, refetchOnMount: 'always' });
  const back = paperBack(user, state, 'GB');
  if (query.isLoading) return <PageStack><Skeleton height={240} /></PageStack>;
  if (!query.data) {
    const status = query.error?.status;
    return (
      <PageStack>
        <StatePanel title={status === 404 ? 'ไม่พบใบยืมสินค้านี้' : status === 403 ? 'ไม่มีสิทธิ์ดูใบยืมสินค้านี้' : 'โหลดใบยืมสินค้าไม่สำเร็จ'} description={<Link to={back} className="text-link">กลับไปหน้า ส่งของออก</Link>}
          action={status && status < 500 ? null : <Button type="button" variant="secondary" onClick={() => query.refetch()}>ลองอีกครั้ง</Button>} />
      </PageStack>
    );
  }
  const loan = query.data;
  const manager = Boolean(user.canPlanDeliveries);
  const open = isOpenLoan(loan);
  const [words, tone] = dueState(loan);
  const tag = <StateTag phone={phone} tone={open && tone === 'neutral' ? 'now' : tone}>{loan.state === 'OVERDUE' && !phone ? `เกินกำหนด ${loan.daysLate} วัน` : words}</StateTag>;
  const closed = loan.qtyClosed > 0;
  const live = loan.state !== 'CANCELLED';
  const linkState = { back, backLabel: 'ส่งของออก' };
  const toReturn = `รับคืน ${qtyText(loan.qtyOut)} แผ่น`;
  const note = !live ? `ยกเลิกแล้ว · ${joined(loan.cancelReason, loan.cancelledByName)}`
    : closed ? 'ของที่ปิดยอดกลับมา ให้เปิดยอดกลับก่อน แล้วออกใบรับคืน'
      : loan.hasActiveReturn ? 'มีใบรับคืนแล้ว ยกเลิกใบยืมไม่ได้จนกว่าจะยกเลิกใบรับคืนก่อน' : null;
  const btn = phone ? 'min-h-11' : undefined;
  const files = ['pdf', 'xlsx'].map((format) => <FileButton key={format} format={format} name={`ใบยืมสินค้า-${loan.docNumber}`} className={btn} load={(f) => api.goodsLoans.file(loan.id, f)} />);
  const extend = manager && open ? <Button type="button" variant="secondary" className={btn} data-testid="loan-extend" onClick={() => setDialog('extend')}>ต่อเวลา</Button> : null;
  const take = manager && open ? <Button type="button" className={phone ? 'min-h-12' : undefined} data-testid="loan-take" onClick={() => setDialog('return')}>{toReturn}</Button> : null;
  const rare = !manager || !live ? null : (
    <>
      {open ? <Button type="button" variant={phone ? 'text' : 'secondary'} className={btn} data-testid="loan-write-off" onClick={() => setDialog('writeOff')}>ปิดยอดที่ไม่ได้คืน</Button> : null}
      {closed ? <Button type="button" variant="secondary" className={btn} data-testid="loan-reopen" onClick={() => setDialog('reopen')}>เปิดยอดกลับ</Button>
        : <Button type="button" variant={phone ? 'text' : 'secondary'} className={cn(btn, 'text-danger-dark')} disabled={loan.hasActiveReturn} data-testid="loan-cancel" onClick={() => setDialog('cancel')}>ยกเลิกใบยืม</Button>}
    </>
  );
  const stats = <Stats items={[
    ['ยืมไป', qtyText(loan.qtyLent)], ['คืนแล้ว', qtyText(loan.qtyReturned)], ...(closed ? [['ปิดยอดที่ไม่ได้คืน', qtyText(loan.qtyClosed)]] : []),
    ['ค้างคืน', qtyText(loan.qtyOut), loan.state === 'OVERDUE'], ...(closed || phone ? [] : [['กำหนดคืน', formatThaiDate(loan.dueOn)]]),
  ]} />;
  const done = async () => { setDialog(null); await refresh(); };
  const Dialog = DIALOGS[dialog];
  const windows = (
    <>
      {Dialog ? <Dialog loan={loan} onDone={done} onClose={() => setDialog(null)} /> : null}
      {dialog === 'return' ? <GoodsReturnForm loanId={loan.id} onClose={() => setDialog(null)} onIssued={({ goodsReturn, warnings }) => navigate(`/shipping/returns/${goodsReturn.id}`, { state: { ...linkState, warnings } })} /> : null}
    </>
  );
  // What was short when it was issued: said until something else happens to the loan (the browser keeps the state over a reload).
  const warnings = loan.history.length === 1 ? <SavedWarnings warnings={state?.warnings} done="ออกใบยืมแล้ว" /> : null;
  const facts = joined(loan.contactName ? `ผู้ติดต่อ ${loan.contactName}` : null, loan.borrowerPhone ? `โทร ${loan.borrowerPhone}` : null, loan.note ? `หมายเหตุ ${loan.note}` : null);

  if (phone) {
    return (
      <PhoneStack data-testid="loan-page">
        <PhoneHeader title={<span className="font-mono">{loan.docNumber}</span>} back={{ to: back, label: 'กลับ' }} />
        {warnings}
        <div className="grid gap-1 px-1">
          <div className="flex items-start justify-between gap-2"><h1 className="m-0 min-w-0 text-xl font-bold [overflow-wrap:anywhere]">{holderOf(loan)}</h1>{tag}</div>
          <small className="text-sm text-text-muted">{joined(`ผู้ยืม ${loan.borrowerName}`, loan.ticketCode ? `งาน ${loan.ticketCode}` : 'ไม่มีงาน')}</small>
          <small className="text-sm text-text-muted">{joined(`ยืม ${shortDay(loan.loanedOn)}`, `กำหนดคืน ${formatThaiDate(loan.dueOn)}`)}</small>
          {facts ? <small className="text-sm text-text-muted [overflow-wrap:anywhere]">{facts}</small> : null}
        </div>
        {stats}
        <PhoneSection title="สินค้าที่ยืม" meta={`จาก${loan.placeName}`}><PhoneCard><PhoneLines loan={loan} /></PhoneCard></PhoneSection>
        <div className="grid auto-cols-fr grid-flow-col gap-2">{extend}{files}</div>
        {rare ? <div className="grid justify-items-center gap-1">{rare}</div> : null}
        {note ? <p className="m-0 px-1 text-sm text-text-muted">{note}</p> : null}
        <PhoneSection title="ประวัติ"><PhoneCard><PaperHistory phone rows={historyRows(loan, linkState)} /></PhoneCard></PhoneSection>
        {take ? <PhoneActionBar>{take}</PhoneActionBar> : null}
        {windows}
      </PhoneStack>
    );
  }
  return (
    <div className={deskPage} data-testid="loan-page">
      <DeskCrumb items={[{ label: 'ส่งของออก', to: back }, { label: 'ใบยืมสินค้า' }]} />
      <DeskHead title={<span className="flex flex-wrap items-center gap-2.5"><span className="font-mono">{loan.docNumber}</span>{tag}</span>}
        sub={<>{joined(`ผู้ยืม ${loan.borrowerName}`, holderOf(loan), loan.ticketCode ? `งาน ${loan.ticketCode}` : 'ไม่มีงาน')}{facts ? <span className="block">{facts}</span> : null}</>}>
        {files}{extend}{take}
      </DeskHead>
      {warnings}
      {stats}
      <div className={deskCols}>
        <div className={deskStack}>
          <DeskPanel title="สินค้าที่ยืม" meta={`จาก${loan.placeName} · หน่วยเป็นแผ่น`}>
            <Lines loan={loan} />
            {note || rare ? <div className={deskFoot}>{note ? <span className="mr-auto text-sm text-text-muted [overflow-wrap:anywhere]">{note}</span> : null}{rare}</div> : null}
          </DeskPanel>
        </div>
        <DeskPanel title="ประวัติ"><PaperHistory rows={historyRows(loan, linkState)} /></DeskPanel>
      </div>
      {windows}
    </div>
  );
}
