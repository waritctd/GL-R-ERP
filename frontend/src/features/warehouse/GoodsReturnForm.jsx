/* Tokens only. ออกใบรับคืนสินค้า (spec 0032, board DD9): goods come back on a loan, from the return pile or from a customer. Good pieces go
 * into stock, damaged ones only count as returned. From a loan everything is filled in, so a full return is two taps (GoodsReturnService). */
import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { deskTable } from '../../components/common/desk.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { Skeleton } from '../../components/common/Skeleton.jsx';
import { ThaiDateInput } from '../../components/common/ThaiDateInput.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { cn } from '../../utils/cn.js';
import { bangkokTodayIso } from '../../utils/format.js';
import {
  Choice, CustomerDetails, customerDetails, FIELD, Field, FormError, holderOf, itemName, JobPicker, joined, LABEL_SM, ModelPicker, NumberInput, Picked, PickDialog, PlaceSelect, qtyProblem, qtyText,
  sumQty, SystemBox, TextField, useClientKey, useRefreshPapers,
} from './paperParts.jsx';

const SOURCES = [['LOAN', 'ใบยืม'], ['PILE', 'กองคืน'], ['CUSTOMER', 'ลูกค้า']];
const RETURN_DETAILS = ['customerCode', 'contactName', 'address'];
const LOAN_REASON = 'คืนของที่ยืม';
const PILE_NOTE = 'รับคืนจากกองคืน';
const text = (v) => String(v ?? '').trim() || null;
const both = (l) => sumQty([l.good, l.damaged]);
/** A loan's open lines, all of them back in good condition: the usual case, so the manager only presses the button. */
export const loanLines = (loan) => loan.lines.filter((l) => l.qtyOut > 0)
  .map((l) => ({ key: String(l.id), goodsLoanLineId: l.id, stockModelId: l.stockModelId, itemCode: l.itemCode, description: l.description, out: Number(l.qtyOut), good: String(Number(l.qtyOut)), damaged: '0', reason: LOAN_REASON }));

/** What stops the paper, or null. On a loan a line left at 0 simply did not come back. */
export function returnProblem(d) {
  if (d.source === 'LOAN' && !d.loan) return 'เลือกใบยืม';
  if (d.source === 'CUSTOMER' && !text(d.customerName)) return 'ใส่ชื่อลูกค้า หรือเลือกงาน';
  if (d.placeId == null) return 'เลือกที่รับเข้า';
  if (!d.returnedOn) return 'ใส่วันที่รับคืน';
  if (!d.lines.length) return 'เพิ่มสินค้าอย่างน้อย 1 รายการ';
  for (const [i, l] of d.lines.entries()) {
    const where = `รายการที่ ${i + 1}: `;
    const wrong = qtyProblem('สภาพดี', l.good) ?? qtyProblem('ชำรุด', l.damaged);
    if (wrong) return where + wrong;
    if (!l.stockModelId && !text(l.description)) return `${where}ใส่ชื่อสินค้า`;
    if (l.out != null && both(l) > l.out) return `${where}คืนได้ไม่เกินยอดที่ค้างอยู่ ${qtyText(l.out)} แผ่น`;
    if (d.source !== 'LOAN' && !(both(l) > 0)) return `${where}ใส่จำนวนที่รับคืน`;
    if (both(l) > 0 && !text(l.reason)) return `${where}ใส่เนื่องจาก`;
  }
  return d.lines.some((l) => both(l) > 0) ? null : 'ใส่จำนวนที่รับคืนอย่างน้อย 1 รายการ';
}

/** `loanId`: opened from a loan. Else the manager picks where the goods come from. */
export function GoodsReturnForm({ loanId = null, onClose, onIssued }) {
  const places = useQuery({ queryKey: queryKeys.goodsLoanPick('places'), queryFn: () => api.goodsLoans.places().then((r) => r.places) });
  const loan = useQuery({ queryKey: queryKeys.goodsLoan(loanId ?? 0), queryFn: () => api.goodsLoans.get(loanId).then((r) => r.goodsLoan), enabled: loanId != null, refetchOnMount: 'always' });
  // The loan as first read fresh. A later read of it (a phone that reconnects) must not reset the form: the typed numbers and the key stay.
  const [start, setStart] = useState(null);
  if (loanId != null && !start && loan.data && !loan.isFetching && !loan.error) setStart(loan.data);
  const ready = places.data && (loanId == null || start);
  if (!ready) {
    const failed = places.error ?? loan.error;
    return <Modal title="ออกใบรับคืนสินค้า" onClose={onClose} testId="return-form">{failed ? <FormError>{failed.message}</FormError> : <Skeleton height={200} />}</Modal>;
  }
  return <Fields places={places.data} start={start} onClose={onClose} onIssued={onIssued} />;
}

function Fields({ places, start, onClose, onIssued }) {
  const phone = useIsMobile();
  const clientKey = useClientKey();
  const refresh = useRefreshPapers();
  const today = bangkokTodayIso();
  const [picking, setPicking] = useState(null); // 'loan' | 'job' | 'model'
  const [problem, setProblem] = useState(null);
  const blank = { loan: null, job: null, details: {}, customerName: '', returnedByName: '', lines: [], note: '' };
  const [d, setD] = useState(() => ({ ...blank, source: 'LOAN', placeId: places[0]?.id ?? null, returnedOn: today, ...(start ? { loan: start, placeId: start.stockPlaceId, lines: loanLines(start) } : {}) }));
  const set = (patch) => { setProblem(null); setD((cur) => ({ ...cur, ...patch })); };
  const setLine = (key, patch) => { setProblem(null); setD((cur) => ({ ...cur, lines: cur.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) })); };
  // The loan's own place may be closed by now; its goods still come back there.
  const allPlaces = d.loan && !places.some((p) => p.id === d.loan.stockPlaceId) ? [...places, { id: d.loan.stockPlaceId, name: d.loan.placeName }] : places;
  const place = allPlaces.find((p) => p.id === d.placeId) ?? null;
  const onLoan = d.source === 'LOAN';
  const customer = d.source === 'CUSTOMER';
  const details = customerDetails(d.details, d.job);

  const openLoan = useMutation({
    mutationFn: (row) => api.goodsLoans.get(row.id),
    onSuccess: ({ goodsLoan }) => { setPicking(null); set({ loan: goodsLoan, placeId: goodsLoan.stockPlaceId, lines: loanLines(goodsLoan) }); },
    onError: (e) => { setPicking(null); setProblem(e.message); },
  });
  const issue = useMutation({
    mutationFn: () => api.goodsReturns.issue({
      clientKey, source: d.source, loanId: onLoan ? d.loan.id : null, ticketId: customer ? d.job?.ticketId ?? null : null, customerCode: customer ? text(details.customerCode) : null,
      customerName: customer ? text(d.customerName) : null, address: customer ? text(details.address) : null, contactName: customer ? text(details.contactName) : null,
      returnedByName: onLoan ? d.loan.borrowerName : text(d.returnedByName), stockPlaceId: d.placeId, returnedOn: d.returnedOn, note: text(d.note),
      lines: d.lines.filter((l) => both(l) > 0).map((l) => ({ goodsLoanLineId: l.goodsLoanLineId ?? null, stockModelId: l.stockModelId, itemCode: null,
        description: l.stockModelId || onLoan ? null : text(l.description), qtyGood: Number(l.good || 0), qtyDamaged: Number(l.damaged || 0), reason: text(l.reason) })),
    }),
    onSuccess: async (saved) => { await refresh(); onIssued(saved); },
  });
  const send = () => { const stop = returnProblem(d); setProblem(stop); if (!stop) issue.mutate(); };

  const addLine = (line) => {
    setPicking(null);
    set({ lines: [...d.lines, { key: crypto.randomUUID(), stockModelId: null, itemCode: null, description: '', good: '', damaged: '0', reason: d.lines.at(-1)?.reason ?? '', ...line }] });
  };
  const pickJob = (job) => { setPicking(null); set({ job, details: {}, customerName: job.customerName ?? d.customerName, returnedByName: d.returnedByName || (job.contactName ?? '') }); };
  // On a loan the two add up to what is out at most, so a broken piece comes off the good ones by itself.
  const setDamaged = (l) => (v) => setLine(l.key, { damaged: v, ...(l.out != null && sumQty([l.good, v]) > l.out ? { good: String(Math.max(0, sumQty([l.out, -Number(v || 0)]))) } : {}) });

  const total = sumQty(d.lines.map(both));
  const damaged = sumQty(d.lines.map((l) => l.damaged));
  const stocked = d.lines.filter((l) => l.stockModelId && Number(l.good) > 0);
  const good = sumQty(stocked.map((l) => l.good));
  const typed = d.lines.filter((l) => !l.stockModelId && text(l.description) && both(l) > 0);
  const left = onLoan && d.loan ? sumQty([d.loan.qtyOut, -total]) : null;

  const item = (l) => (l.stockModelId || onLoan
    ? <><b className={cn(l.itemCode && 'font-mono')}>{itemName(l)}</b>{l.itemCode ? <small className="block text-sm font-normal text-text-muted">{l.description}</small> : null}{l.stockModelId ? null : <small className="block text-sm font-normal text-text-muted">พิมพ์เอง ไม่นับสต็อก</small>}</>
    : <><input className={FIELD} aria-label="ชื่อสินค้า" placeholder="ชื่อสินค้า" maxLength={255} value={l.description} data-testid="return-typed" onChange={(e) => setLine(l.key, { description: e.target.value })} /><small className="block text-sm font-normal text-text-muted">พิมพ์เอง ไม่นับสต็อก</small></>);
  const inputs = (l, i) => ({
    good: <NumberInput aria-label={`สภาพดี รายการที่ ${i + 1}`} value={l.good} data-testid={`return-good-${i}`} onChange={(v) => setLine(l.key, { good: v })} />,
    damaged: <NumberInput aria-label={`ชำรุด รายการที่ ${i + 1}`} value={l.damaged} data-testid={`return-damaged-${i}`} onChange={setDamaged(l)} />,
    reason: <input className={FIELD} aria-label={`เนื่องจาก รายการที่ ${i + 1}`} placeholder="เนื่องจาก" maxLength={255} value={l.reason} data-testid={`return-reason-${i}`} onChange={(e) => setLine(l.key, { reason: e.target.value })} />,
    drop: onLoan ? null : <Button type="button" variant="text" className="size-9 mobile:size-11" aria-label={`ลบรายการที่ ${i + 1}`} onClick={() => set({ lines: d.lines.filter((x) => x.key !== l.key) })}><Icon name="close" size={16} /></Button>,
  });
  const { th, td, num: right } = deskTable;
  const date = <Field label="วันที่รับคืน"><ThaiDateInput className={FIELD} aria-label="วันที่รับคืน" value={d.returnedOn} min={d.loan?.loanedOn} max={today} onChange={(e) => set({ returnedOn: e.target.value })} /></Field>;
  const into = <PlaceSelect label="รับเข้าที่" value={d.placeId} places={allPlaces} onChange={(placeId) => set({ placeId })} />;
  const ready = !onLoan || d.loan;

  return (
    <>
      <Modal title="ออกใบรับคืนสินค้า" subtitle="สต็อกเพิ่มเมื่อกดออกใบ" onClose={issue.isPending ? undefined : onClose} testId="return-form" footer={(
        <>
          <Button type="button" variant="secondary" disabled={issue.isPending} onClick={onClose}>ยกเลิก</Button>
          <Button type="button" className="mobile:min-h-12" disabled={issue.isPending} data-testid="return-issue" onClick={send}>{issue.isPending ? 'กำลังออกใบรับคืน…' : `ออกใบรับคืน${total > 0 ? ` ${qtyText(total)} แผ่น` : ''}`}</Button>
        </>
      )}>
        <div className="grid gap-4">
          <Choice label="รับคืนจาก" items={SOURCES} value={d.source} onChange={(source) => set({ ...blank, source, placeId: places[0]?.id ?? null, note: source === 'PILE' ? PILE_NOTE : '' })} />
          {onLoan ? (
            <Picked label="ใบยืม" empty="เลือกใบยืมที่ยังค้างคืน" testId="return-pick-loan" title={d.loan && joined(d.loan.docNumber, holderOf(d.loan))}
              sub={d.loan && joined(d.loan.borrowerName, `ค้างคืน ${qtyText(d.loan.qtyOut)} แผ่น`)} onPick={() => setPicking('loan')} />
          ) : null}
          {customer ? (
            <Picked label="งาน" hint="ไม่บังคับ" empty="เลือกงาน หรือเว้นว่างได้" testId="return-pick-job" title={d.job && (d.job.customerName || d.job.ticketCode)}
              sub={d.job && joined(d.job.ticketCode, d.job.invoiceNumber ? `ใบกำกับ ${d.job.invoiceNumber}` : null)} onPick={() => setPicking('job')} onClear={() => set({ job: null })} />
          ) : null}
          {ready ? (
            <div className="grid grid-cols-2 gap-4 mobile:grid-cols-1">
              {customer && !d.job?.customerName ? <TextField label="ชื่อลูกค้า" maxLength={255} value={d.customerName} data-testid="return-customer" onChange={(v) => set({ customerName: v })} /> : null}
              {d.source === 'PILE' ? <TextField label="หมายเหตุ" maxLength={500} value={d.note} onChange={(v) => set({ note: v })} /> : null}
              {date}
              {into}
              {customer ? <TextField label="ผู้ส่งคืน" maxLength={255} value={d.returnedByName} onChange={(v) => set({ returnedByName: v })} /> : null}
            </div>
          ) : null}

          {customer ? <CustomerDetails values={details} fields={RETURN_DETAILS} fromJob={!!d.job && !Object.keys(d.details).length} onChange={(v) => set({ details: { ...d.details, ...v } })} /> : null}

          {ready ? (
            <section className="grid gap-2.5" aria-label="สินค้าที่รับคืน">
              {phone ? (
                <>
                  <p className="m-0 flex justify-between text-sm"><b className="text-text-secondary">สินค้าที่รับคืน</b><span className="text-text-muted">แผ่น</span></p>
                  {d.lines.length ? (
                    <ul className="m-0 list-none divide-y divide-border-subtle rounded-md border border-solid border-border p-0">
                      {d.lines.map((l, i) => {
                        const f = inputs(l, i);
                        return (
                          <li key={l.key} className="grid gap-2 px-4 py-3">
                            <div className="flex items-start justify-between gap-2"><span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{item(l)}</span>{l.out != null ? <b className="flex-none">ค้าง {qtyText(l.out)}</b> : f.drop}</div>
                            <div className="grid grid-cols-2 gap-2"><span className={LABEL_SM}>สภาพดี{f.good}</span><span className={LABEL_SM}>ชำรุด{f.damaged}</span></div>
                            <span className={LABEL_SM}>เนื่องจาก{f.reason}</span>
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                </>
              ) : d.lines.length ? (
                <div className="-mx-5 overflow-x-auto">
                  <table className={deskTable.table}>
                    <thead><tr><th className={th}>สินค้า</th>{onLoan ? <th className={cn(th, right)}>ค้างคืน</th> : null}<th className={cn(th, right)}>สภาพดี</th><th className={cn(th, right)}>ชำรุด</th><th className={th}>เนื่องจาก</th>{onLoan ? <th className={cn(th, right)}>ยังค้างอีก</th> : <th className={th} aria-label="ลบ" />}</tr></thead>
                    <tbody>
                      {d.lines.map((l, i) => {
                        const f = inputs(l, i);
                        return (
                          <tr key={l.key}>
                            <td className={cn(td, 'min-w-36')}>{item(l)}</td>{onLoan ? <td className={cn(td, right, 'pt-4')}><b>{qtyText(l.out)}</b></td> : null}
                            <td className={cn(td, 'w-24')}>{f.good}</td><td className={cn(td, 'w-24')}>{f.damaged}</td><td className={cn(td, 'w-48')}>{f.reason}</td>
                            {onLoan ? <td className={cn(td, right, 'pt-4')}><b className={cn(both(l) > l.out && 'text-danger-dark')}>{qtyText(sumQty([l.out, -both(l)]))}</b></td> : <td className={cn(td, 'w-9 px-0')}>{f.drop}</td>}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : null}
              {onLoan ? null : <Button type="button" variant="secondary" className="justify-self-start mobile:w-full" disabled={!place} data-testid="return-add" onClick={() => setPicking('model')}><Icon name="plus" size={16} />เพิ่มสินค้า</Button>}
            </section>
          ) : null}

          {total > 0 ? (
            <SystemBox items={[
              good > 0 ? <>บวก Stock ปัจจุบัน {qtyText(good)} แผ่น ที่{place?.name}{damaged > 0 || !onLoan ? ' เฉพาะสภาพดี' : ''}<br />{stocked.map((l) => `${itemName(l)} +${qtyText(l.good)}`).join(' · ')}</> : null,
              damaged > 0 ? `ชำรุด ${qtyText(damaged)} แผ่น ${onLoan ? 'นับว่าคืนแล้ว แต่ไม่กลับเข้า Stock' : 'พิมพ์ในใบ แต่ไม่เข้า Stock'}` : null,
              typed.length ? `${typed.map((l) => l.description.trim()).join(', ')} พิมพ์ในใบ แต่ไม่เข้า Stock` : null,
              left > 0 ? `ใบยืม ${d.loan.docNumber} ยังเปิดอยู่ ค้างคืน ${qtyText(left)} แผ่น` : null,
              left === 0 ? `คืนครบแล้ว ปิดใบยืม ${d.loan.docNumber} ให้เอง` : null,
              left === 0 ? 'ออกจาก ยืมอยู่ และ เกินกำหนดคืน' : null,
              customer ? (d.job ? 'ใบนี้ไม่ลดยอดเงินของงาน บัญชีออกใบลดหนี้เอง โดยเห็นเลขใบรับคืนนี้ที่งาน' : 'ใบนี้ไม่ลดยอดเงินของลูกค้า บัญชีออกใบลดหนี้เอง') : null,
            ]} />
          ) : null}
          <FormError>{problem ?? issue.error?.message}</FormError>
        </div>
      </Modal>
      {picking === 'loan' ? (
        <PickDialog title="เลือกใบยืม" placeholder="ค้นหาเลขที่ใบยืม ผู้ยืม ลูกค้า หรือรหัสสินค้า" what="loans" load={(q) => api.goodsLoans.list({ view: 'out', q, size: 30 }).then((r) => r.items)}
          row={(g) => ({ key: g.id, title: joined(g.docNumber, holderOf(g)), sub: g.borrowerName, right: `ค้าง ${qtyText(g.qtyOut)}` })} onPick={(g) => openLoan.mutate(g)} onClose={() => setPicking(null)} />
      ) : null}
      {picking === 'job' ? <JobPicker use="return" onPick={pickJob} onClose={() => setPicking(null)} /> : null}
      {picking === 'model' ? (
        <ModelPicker place={place} onPick={(m) => addLine({ stockModelId: m.id, itemCode: m.code, description: [m.name, m.sizeLabel].filter(Boolean).join(' ') })} onTyped={(t) => addLine({ description: t })} onClose={() => setPicking(null)} />
      ) : null}
    </>
  );
}
