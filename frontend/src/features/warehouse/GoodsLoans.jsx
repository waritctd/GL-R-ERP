/* Tokens only. The two paper lists of ส่งของออก (spec 0032): ใบยืมสินค้า (board DD8 1-2, the longest overdue on top) and ใบรับคืนสินค้า
 * (board DD9 4). The server decides which papers a reader sees; only the warehouse manager gets รับคืน and the number control. */
import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { deskTable } from '../../components/common/desk.jsx';
import { PhoneCard, PhoneKv, PHONE_PAD, PhoneStack } from '../../components/common/phone.jsx';
import { Skeleton } from '../../components/common/Skeleton.jsx';
import { StatePanel } from '../../components/common/StatePanel.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { cn } from '../../utils/cn.js';
import { bangkokTodayIso, formatThaiDate } from '../../utils/format.js';
import { NextNumber } from './GoodsIssue.jsx';
import { GoodsLoanForm } from './GoodsLoanForm.jsx';
import { GoodsReturnForm } from './GoodsReturnForm.jsx';
import { holderOf, joined, qtyText, StateTag } from './paperParts.jsx';

const SIZE = 50;
const BTN = 'min-h-8 mobile:min-h-11';
const TONES = { bad: 'text-danger-dark', warn: 'text-warning-dark', ok: 'text-success-dark', neutral: 'text-text-muted' };

/** How a loan stands against its due date: [words, tone]. `daysLate` is the server's, 0 until the day after the due date. */
export function dueState({ state, daysLate, dueOn }) {
  if (state === 'RETURNED') return ['คืนครบแล้ว', 'ok'];
  if (state === 'WRITTEN_OFF') return ['ปิดยอดแล้ว', 'neutral'];
  if (state === 'CANCELLED') return ['ยกเลิก', 'bad'];
  if (daysLate > 0) return [`เกิน ${daysLate} วัน`, 'bad'];
  const left = Math.round((Date.parse(dueOn) - Date.parse(bangkokTodayIso())) / 86400000);
  if (left <= 1) return [left < 1 ? 'ครบวันนี้' : 'ครบพรุ่งนี้', 'warn'];
  return [`อีก ${left} วัน`, 'neutral'];
}
export const isOpenLoan = (loan) => loan.state === 'OUT' || loan.state === 'OVERDUE';
export const returnSource = (r) => (r.source === 'LOAN' ? `ใบยืม ${r.loanNumber}` : r.source === 'PILE' ? 'กองคืน' : 'ลูกค้า');

/** ออกใบยืม or ออกใบรับคืน open from here, and a saved paper opens on its own page, where it is printed. */
export function PaperForms({ form, onClose }) {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const from = { back: `${pathname}${search}`, backLabel: 'ส่งของออก' };
  if (form?.kind === 'loan') return <GoodsLoanForm onClose={onClose} onIssued={({ goodsLoan, warnings }) => navigate(`/shipping/loans/${goodsLoan.id}`, { state: { ...from, warnings } })} />;
  if (form?.kind === 'return') return <GoodsReturnForm loanId={form.loanId} onClose={onClose} onIssued={({ goodsReturn, warnings }) => navigate(`/shipping/returns/${goodsReturn.id}`, { state: { ...from, warnings } })} />;
  return null;
}

function Pager({ page, total, onPage }) {
  const pages = Math.max(1, Math.ceil(total / SIZE));
  if (pages < 2) return null;
  return (
    <span className="flex items-center gap-1.5">
      <Button type="button" variant="secondary" className={BTN} disabled={page <= 0} onClick={() => onPage(page - 1)}>ก่อนหน้า</Button>
      <span>หน้า {page + 1} / {pages}</span>
      <Button type="button" variant="secondary" className={BTN} disabled={page + 1 >= pages} onClick={() => onPage(page + 1)}>ถัดไป</Button>
    </span>
  );
}

function List({ query, label, failed, empty, columns, row, card, foot, page, onPage, prefix }) {
  const phone = useIsMobile();
  if (query.isLoading) return <Skeleton height={200} />;
  if (query.isError) return <StatePanel state="error" title={failed} description={query.error.message} action={<Button type="button" variant="secondary" onClick={() => query.refetch()}>ลองอีกครั้ง</Button>} />;
  const { items, total } = query.data;
  const none = <p className="m-0 px-5 py-4 text-sm text-text-muted" data-testid="paper-empty">{empty}</p>;
  const end = <><span data-testid="paper-total">แสดง {items.length} จาก {total} ใบ{foot && items.length ? ` · ${foot}` : ''}</span><Pager page={page} total={total} onPage={onPage} /></>;
  if (phone) {
    return (
      <section aria-label={label}>
        <PhoneStack className="gap-3">
          {prefix ? <PhoneCard><NextNumber prefix={prefix} /></PhoneCard> : null}
          {items.length ? items.map((item) => <PhoneCard key={item.id} className={PHONE_PAD} data-testid={`paper-row-${item.id}`}>{card(item)}</PhoneCard>) : <PhoneCard>{none}</PhoneCard>}
          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-sm text-text-muted">{end}</div>
        </PhoneStack>
      </section>
    );
  }
  return (
    <section className="min-w-0 overflow-hidden rounded-md border border-solid border-border bg-surface" aria-label={label}>
      {prefix ? <NextNumber prefix={prefix} /> : null}
      {items.length ? (
        <div className="overflow-x-auto">
          <table className={cn(deskTable.table, '[&_tbody_td]:align-middle')}>
            <thead><tr>{columns.map(([text, right]) => <th key={text} className={cn(deskTable.th, right && 'text-right')}>{text}</th>)}</tr></thead>
            <tbody>{items.map((item) => <tr key={item.id} data-testid={`paper-row-${item.id}`}>{row(item)}</tr>)}</tbody>
          </table>
        </div>
      ) : none}
      <div className="flex flex-wrap items-center justify-between gap-2 border-0 border-t border-solid border-border-subtle bg-surface-muted px-5 py-3 text-xs text-text-muted">{end}</div>
    </section>
  );
}

function useOpenPaper() {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  return (path) => navigate(path, { state: { back: `${pathname}${search}`, backLabel: 'ส่งของออก' } });
}

function NumberLink({ path, number, date, onOpen }) {
  return (
    <>
      <a href={path} className="font-mono text-sm font-bold text-link no-underline hover:underline" onClick={(e) => { e.preventDefault(); onOpen(path); }}>{number}</a>
      <small className={deskTable.small}>{formatThaiDate(date)}</small>
    </>
  );
}

const LOAN_COLUMNS = [['เลขที่ใบยืม'], ['ผู้ยืม'], ['ของไปอยู่กับ'], ['ยืมไป (แผ่น)', true], ['คืนแล้ว', true], ['ค้างคืน', true], ['กำหนดคืน'], ['การทำงานต่อ', true]];

/** `view`: out | overdue | all. `canWrite`: the warehouse manager. */
export function LoanList({ view, q, page, onPage, canWrite }) {
  const [form, setForm] = useState(null);
  const open = useOpenPaper();
  const params = { view, q, page, size: SIZE };
  const query = useQuery({ queryKey: queryKeys.goodsLoans(params), queryFn: () => api.goodsLoans.list(params), placeholderData: (p) => p });
  const { td, num, small } = deskTable;
  const path = (g) => `/shipping/loans/${g.id}`;
  const take = (g) => (canWrite && isOpenLoan(g) ? <Button type="button" className={BTN} data-testid={`loan-return-${g.id}`} onClick={() => setForm({ kind: 'return', loanId: g.id })}>รับคืน</Button> : null);
  const see = (g) => <Button type="button" variant="secondary" className={BTN} data-testid={`loan-open-${g.id}`} onClick={() => open(path(g))}>ดูใบยืม</Button>;
  return (
    <>
      <List query={query} label="ใบยืมสินค้า" failed="โหลดใบยืมสินค้าไม่สำเร็จ" page={page} onPage={onPage} prefix={canWrite ? 'GB' : null}
        empty={q ? 'ไม่พบใบยืมที่ตรงกับที่ค้นหา' : view === 'overdue' ? 'ไม่มีใบยืมที่เกินกำหนดคืน' : view === 'out' ? 'ไม่มีของที่ยืมอยู่' : 'ยังไม่มีใบยืมสินค้า'}
        foot={view === 'all' ? null : 'เกินกำหนดนานสุดอยู่บนสุด'} columns={LOAN_COLUMNS}
        row={(g) => {
          const [words, tone] = dueState(g);
          return (
            <>
              <td className={td}><NumberLink path={path(g)} number={g.docNumber} date={g.loanedOn} onOpen={open} /></td>
              <td className={cn(td, '[overflow-wrap:anywhere]')}><b>{g.borrowerName}</b></td>
              <td className={cn(td, '[overflow-wrap:anywhere]')}><b>{holderOf(g)}</b><small className={small}>{g.ticketCode ?? 'ไม่มีงาน'}</small></td>
              <td className={cn(td, num)}><b>{qtyText(g.qtyLent)}</b><small className={small}>{g.lineCount} รุ่น</small></td>
              <td className={cn(td, num)}><b>{qtyText(g.qtyReturned)}</b></td>
              <td className={cn(td, num)}><b>{qtyText(g.qtyOut)}</b></td>
              <td className={cn(td, 'whitespace-nowrap')}><b>{formatThaiDate(g.dueOn)}</b><small className={cn('block text-xs font-bold', TONES[tone])}>{words}</small></td>
              <td className={td}><span className="flex justify-end gap-1.5">{see(g)}{take(g)}</span></td>
            </>
          );
        }}
        card={(g) => {
          const [words, tone] = dueState(g);
          return (
            <>
              <div className="flex items-start justify-between gap-3">
                <span className="grid min-w-0 gap-0.5"><b className="text-lg [overflow-wrap:anywhere]">{holderOf(g)}</b><small className="text-sm text-text-muted"><span className="font-mono">{g.docNumber}</span> · {g.borrowerName}</small></span>
                <b className={cn('flex-none text-md', TONES[tone])}>{words}</b>
              </div>
              <PhoneKv label="ค้างคืน">{qtyText(g.qtyOut)} จาก {qtyText(g.qtyLent)} แผ่น</PhoneKv>
              <PhoneKv label="กำหนดคืน">{formatThaiDate(g.dueOn)}</PhoneKv>
              <div className="grid auto-cols-fr grid-flow-col gap-2">{see(g)}{take(g)}</div>
            </>
          );
        }} />
      <PaperForms form={form} onClose={() => setForm(null)} />
    </>
  );
}

const RETURN_COLUMNS = [['เลขที่ใบรับคืน'], ['รับคืนจาก'], ['เข้า Stock (แผ่น)', true], ['ชำรุด', true], ['สถานะ'], ['การทำงานต่อ', true]];
const statusTag = (r, phone) => <StateTag phone={phone} tone={r.status === 'CANCELLED' ? 'bad' : 'ok'}>{r.status === 'CANCELLED' ? 'ยกเลิก' : 'ออกแล้ว'}</StateTag>;

export function ReturnList({ q, page, onPage, canWrite }) {
  const open = useOpenPaper();
  const params = { q, page, size: SIZE };
  const query = useQuery({ queryKey: queryKeys.goodsReturns(params), queryFn: () => api.goodsReturns.list(params), placeholderData: (p) => p });
  const { td, num, small } = deskTable;
  const path = (r) => `/shipping/returns/${r.id}`;
  const who = (r) => joined(r.customerName, r.ticketCode) || 'ไม่มีลูกค้า';
  const see = (r) => <Button type="button" variant="secondary" className={BTN} data-testid={`return-open-${r.id}`} onClick={() => open(path(r))}>ดูใบรับคืน</Button>;
  return (
    <List query={query} label="ใบรับคืนสินค้า" failed="โหลดใบรับคืนสินค้าไม่สำเร็จ" page={page} onPage={onPage} prefix={canWrite ? 'GT' : null}
      empty={q ? 'ไม่พบใบรับคืนที่ตรงกับที่ค้นหา' : 'ยังไม่มีใบรับคืนสินค้า'} columns={RETURN_COLUMNS}
      row={(r) => (
        <>
          <td className={td}><NumberLink path={path(r)} number={r.docNumber} date={r.returnedOn} onOpen={open} /></td>
          <td className={cn(td, '[overflow-wrap:anywhere]')}><b>{returnSource(r)}</b><small className={small}>{who(r)}</small></td>
          <td className={cn(td, num)}><b>{qtyText(r.qtyStocked)}</b></td>
          <td className={cn(td, num)}><b>{qtyText(r.qtyDamaged)}</b></td>
          <td className={td}>{statusTag(r, false)}</td>
          <td className={td}><span className="flex justify-end">{see(r)}</span></td>
        </>
      )}
      card={(r) => (
        <>
          <div className="flex items-start justify-between gap-3">
            <span className="grid min-w-0 gap-0.5"><b className="font-mono text-lg">{r.docNumber}</b><small className="text-sm text-text-muted [overflow-wrap:anywhere]">{joined(returnSource(r), who(r))}</small></span>
            {statusTag(r, true)}
          </div>
          <small className="text-sm text-text-muted">{joined(formatThaiDate(r.returnedOn), `เข้า Stock ${qtyText(r.qtyStocked)} แผ่น`, r.qtyDamaged > 0 ? `ชำรุด ${qtyText(r.qtyDamaged)}` : null)}</small>
          <div className="grid">{see(r)}</div>
        </>
      )} />
  );
}
