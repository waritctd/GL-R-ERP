/* Tokens only. ออกใบยืมสินค้า (spec 0032, boards DD8 3 and DD13 4): the warehouse manager lends goods. Pressing the button takes them off
 * the stock at once; short stock is said and never stops the paper. The server checks and computes everything again (GoodsLoanService). */
import { useState } from 'react';
import { useMutation, useQueries, useQuery } from '@tanstack/react-query';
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
import { addDaysIso, bangkokTodayIso, formatThaiDate } from '../../utils/format.js';
import {
  Choice, CustomerDetails, customerDetails, FIELD, Field, FormError, JobPicker, joined, LABEL_SM, ModelPicker, NumberInput, Picked, PickDialog, PlaceSelect, qtyProblem, qtyText, StockAlert, sumQty,
  SystemBox, TextField, useClientKey, useRefreshPapers,
} from './paperParts.jsx';

const LOAN_DAYS = 7;
const MAX_PRICE = 999999.9999;
const HOLDERS = [['CUSTOMER', 'ลูกค้า'], ['SHOP', 'ร้านค้า'], ['INTERNAL', 'ใช้ภายใน']];
const HOLDER_LABEL = { CUSTOMER: 'ชื่อลูกค้า', SHOP: 'ชื่อร้านค้า', INTERNAL: 'ใช้ที่ไหน' };
const LOAN_DETAILS = ['customerCode', 'contactName', 'address', 'qtNumber', 'reference'];
const num = (v) => (v === '' || v == null ? null : Number(v));
const text = (v) => String(v ?? '').trim() || null;

/** What stops the paper, in the order of the form, or null. */
export function loanProblem(d) {
  if (!d.borrower) return 'เลือกพนักงานผู้ยืม';
  if (d.holderKind !== 'INTERNAL' && !text(d.holderName)) return `ใส่${HOLDER_LABEL[d.holderKind]}`;
  if (d.placeId == null) return 'เลือกโกดัง';
  if (!d.loanedOn || !d.dueOn) return 'ใส่วันที่ยืมและกำหนดคืน';
  if (!d.lines.length) return 'เพิ่มสินค้าอย่างน้อย 1 รายการ';
  for (const [i, l] of d.lines.entries()) {
    const where = `รายการที่ ${i + 1}: `;
    if (!l.stockModelId && !text(l.description)) return `${where}ใส่ชื่อสินค้า`;
    if (!(Number(l.qtyRequested) > 0) || !(Number(l.qtyLent) > 0)) return `${where}ใส่จำนวนขอยืมและให้ยืม`;
    if (Number(l.qtyLent) > Number(l.qtyRequested)) return `${where}จำนวนให้ยืมต้องไม่เกินจำนวนขอยืม`;
    const wrong = qtyProblem('จำนวนขอยืม', l.qtyRequested) ?? qtyProblem('จำนวนให้ยืม', l.qtyLent) ?? qtyProblem('ราคา/หน่วย', l.unitPrice, MAX_PRICE, 4);
    if (wrong) return where + wrong;
  }
  const priced = d.lines.filter((l) => num(l.unitPrice) != null).length;
  return priced !== 0 && priced !== d.lines.length ? 'ใส่ราคา/หน่วยให้ครบทุกรายการ หรือเว้นว่างทั้งหมด' : null;
}

/** What each model has at the place now, read again whenever the place changes. undefined while it loads. */
function useOnHand(lines, place) {
  const ids = lines.map((l) => l.stockModelId).filter(Boolean);
  const found = useQueries({
    queries: ids.map((id) => ({ queryKey: queryKeys.stockModel(id), queryFn: () => api.stock.model(id).then((r) => r.model), refetchOnMount: 'always' })),
  });
  return (id) => {
    const model = found[ids.indexOf(id)]?.data;
    return model && place ? Number(model.places.find((p) => p.name === place.name)?.qty ?? 0) : undefined;
  };
}

export function GoodsLoanForm({ onClose, onIssued }) {
  const places = useQuery({ queryKey: queryKeys.goodsLoanPick('places'), queryFn: () => api.goodsLoans.places().then((r) => r.places) });
  if (!places.data) {
    return (
      <Modal title="ออกใบยืมสินค้า" onClose={onClose} testId="loan-form">
        {places.isError ? <FormError>{places.error.message}</FormError> : <Skeleton height={200} />}
      </Modal>
    );
  }
  return <Fields places={places.data} onClose={onClose} onIssued={onIssued} />;
}

function Fields({ places, onClose, onIssued }) {
  const phone = useIsMobile();
  const clientKey = useClientKey();
  const refresh = useRefreshPapers();
  const today = bangkokTodayIso();
  const [picking, setPicking] = useState(null); // 'job' | 'borrower' | 'model'
  const [problem, setProblem] = useState(null);
  const [d, setD] = useState(() => ({
    job: null, borrower: null, borrowerPhone: '', details: {}, holderKind: 'CUSTOMER', holderName: '', placeId: places[0]?.id ?? null,
    loanedOn: today, dueOn: addDaysIso(today, LOAN_DAYS), note: '', lines: [],
  }));
  const set = (patch) => { setProblem(null); setD((cur) => ({ ...cur, ...patch })); };
  const setLine = (key, patch) => { setProblem(null); setD((cur) => ({ ...cur, lines: cur.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) })); };
  const place = places.find((p) => p.id === d.placeId) ?? null;
  const onHand = useOnHand(d.lines, place);

  // The งาน's code, address and contact belong to its own customer: a name typed over it does not borrow them.
  const jobCustomer = d.holderKind === 'CUSTOMER' && d.job && text(d.holderName) === text(d.job.customerName) ? d.job : null;
  const details = customerDetails(d.details, d.job && {
    customerCode: jobCustomer?.customerCode, address: jobCustomer?.address, contactName: jobCustomer?.contactName,
    qtNumber: d.job.qtNumber, reference: [d.job.ticketCode, d.job.projectName].filter(Boolean).join(' '),
  });

  const issue = useMutation({
    mutationFn: () => api.goodsLoans.issue({
      clientKey, ticketId: d.job?.ticketId ?? null, borrowerId: d.borrower.id, borrowerPhone: text(d.borrowerPhone), holderKind: d.holderKind,
      customerCode: text(details.customerCode), holderName: text(d.holderName), address: text(details.address), contactName: text(details.contactName),
      qtNumber: text(details.qtNumber), reference: text(details.reference),
      stockPlaceId: d.placeId, loanedOn: d.loanedOn, dueOn: d.dueOn, note: text(d.note),
      lines: d.lines.map((l) => ({ stockModelId: l.stockModelId, itemCode: null, description: l.stockModelId ? null : text(l.description), qtyRequested: Number(l.qtyRequested),
        qtyLent: Number(l.qtyLent), unitPrice: num(l.unitPrice), note: text(l.note) })),
    }),
    onSuccess: async (saved) => { await refresh(); onIssued(saved); },
  });
  const send = () => { const stop = loanProblem(d); setProblem(stop); if (!stop) issue.mutate(); };

  const addLine = (line) => {
    setPicking(null);
    setProblem(null);
    setD((cur) => ({ ...cur, lines: [...cur.lines, { key: crypto.randomUUID(), stockModelId: null, code: null, description: '', qtyRequested: '', qtyLent: '', lentTyped: false, unitPrice: '', note: '', ...line }] }));
  };
  const pickModel = (m) => {
    if (d.lines.some((l) => l.stockModelId === m.id)) { setPicking(null); setProblem(`${m.code || m.name} มีในใบแล้ว แก้จำนวนที่บรรทัดเดิม`); return; }
    addLine({ stockModelId: m.id, code: m.code, description: [m.name, m.sizeLabel].filter(Boolean).join(' ') });
  };
  const pickJob = (job) => {
    setPicking(null);
    set({ job, details: {}, ...(d.holderKind === 'CUSTOMER' && job.customerName ? { holderName: job.customerName } : {}) });
  };
  const askQty = (l) => (v) => setLine(l.key, { qtyRequested: v, ...(l.lentTyped ? {} : { qtyLent: v }) });
  const lendQty = (l) => (v) => setLine(l.key, { qtyLent: v, lentTyped: true });
  const remove = (l) => set({ lines: d.lines.filter((x) => x.key !== l.key) });

  const stocked = d.lines.filter((l) => l.stockModelId && Number(l.qtyLent) > 0);
  const typed = d.lines.filter((l) => !l.stockModelId && text(l.description));
  const left = (l) => { const has = onHand(l.stockModelId); return has === undefined ? undefined : sumQty([has, -Number(l.qtyLent)]); };
  const short = stocked.filter((l) => left(l) < 0);
  const name = (l) => l.code || l.description;

  const item = (l) => (l.stockModelId
    ? <><b className={cn(l.code && 'font-mono')}>{name(l)}</b>{l.code ? <small className="block text-sm font-normal text-text-muted">{l.description}</small> : null}</>
    : <><input className={FIELD} aria-label="ชื่อสินค้า" placeholder="ชื่อสินค้า" maxLength={255} value={l.description} data-testid="loan-typed" onChange={(e) => setLine(l.key, { description: e.target.value })} /><small className="block text-sm font-normal text-text-muted">พิมพ์เอง ไม่นับสต็อก</small></>);
  const has = (l) => {
    if (!l.stockModelId) return '–';
    const n = onHand(l.stockModelId);
    return n === undefined ? '…' : <b className={cn(left(l) < 0 && 'text-warning-dark')}>{qtyText(n)}</b>;
  };
  const inputs = (l, i) => ({
    ask: <NumberInput aria-label={`ขอยืม รายการที่ ${i + 1}`} value={l.qtyRequested} data-testid={`loan-ask-${i}`} onChange={askQty(l)} />,
    lend: <NumberInput aria-label={`ให้ยืม รายการที่ ${i + 1}`} value={l.qtyLent} data-testid={`loan-lend-${i}`} onChange={lendQty(l)} />,
    price: <NumberInput aria-label={`ราคาต่อหน่วย รายการที่ ${i + 1}`} placeholder="เว้นได้" value={l.unitPrice} onChange={(v) => setLine(l.key, { unitPrice: v })} />,
    note: <input className={cn(FIELD, 'px-2')} aria-label={`หมายเหตุ รายการที่ ${i + 1}`} placeholder="หมายเหตุ" maxLength={255} value={l.note} onChange={(e) => setLine(l.key, { note: e.target.value })} />,
    drop: <Button type="button" variant="text" className="size-9 mobile:size-11" aria-label={`ลบรายการที่ ${i + 1}`} onClick={() => remove(l)}><Icon name="close" size={16} /></Button>,
  });
  const { th, td, num: right } = deskTable;

  return (
    <>
      <Modal title="ออกใบยืมสินค้า" subtitle="สต็อกถูกตัดเมื่อกดออกใบ" onClose={issue.isPending ? undefined : onClose} testId="loan-form" footer={(
        <>
          <span className="mr-auto text-sm text-text-muted mobile:text-center">ราคาเว้นว่างทั้งหมด พิมพ์เป็น 0.00</span>
          <Button type="button" variant="secondary" disabled={issue.isPending} onClick={onClose}>ยกเลิก</Button>
          <Button type="button" className="mobile:min-h-12" disabled={issue.isPending} data-testid="loan-issue" onClick={send}>{issue.isPending ? 'กำลังออกใบยืม…' : 'ออกใบยืม'}</Button>
        </>
      )}>
        <div className="grid gap-4">
          <Picked label="งาน" hint="ไม่บังคับ ถ้าเลือก ระบบเติมลูกค้าและ QT ให้" empty="เลือกงาน หรือเว้นว่างได้" testId="loan-pick-job"
            title={d.job && (d.job.customerName || d.job.ticketCode)} sub={d.job && joined(d.job.ticketCode, d.job.qtNumber, d.job.projectName)}
            onPick={() => setPicking('job')} onClear={() => set({ job: null })} />
          <div className="grid grid-cols-2 gap-4 mobile:grid-cols-1">
            <Picked label="พนักงานผู้ยืม" empty="เลือกพนักงาน" testId="loan-pick-borrower" title={d.borrower?.name} onPick={() => setPicking('borrower')} />
            <TextField label="โทร" type="tel" maxLength={50} value={d.borrowerPhone} onChange={(v) => set({ borrowerPhone: v })} />
          </div>
          <Choice label="ของไปอยู่กับ" items={HOLDERS} value={d.holderKind} onChange={(v) => set({ holderKind: v, details: {}, holderName: v === 'CUSTOMER' ? d.job?.customerName ?? '' : '' })} />
          <div className="grid grid-cols-2 gap-4 mobile:grid-cols-1">
            <TextField label={HOLDER_LABEL[d.holderKind]} hint={d.holderKind === 'INTERNAL' ? 'เว้นได้' : null} maxLength={255} value={d.holderName} data-testid="loan-holder" onChange={(v) => set({ holderName: v })} />
            <PlaceSelect label="ตัดสต็อกจาก" value={d.placeId} places={places} onChange={(placeId) => set({ placeId })} />
            {d.holderKind === 'INTERNAL' ? null : (
              <div className="col-span-full"><CustomerDetails values={details} fields={LOAN_DETAILS} fromJob={!!d.job && !Object.keys(d.details).length} onChange={(v) => set({ details: { ...d.details, ...v } })} /></div>
            )}
            <Field label="วันที่ยืม"><ThaiDateInput className={FIELD} aria-label="วันที่ยืม" value={d.loanedOn} max={today} onChange={(e) => set({ loanedOn: e.target.value, dueOn: e.target.value ? addDaysIso(e.target.value, LOAN_DAYS) : '' })} /></Field>
            <Field label="กำหนดคืน" hint={`${LOAN_DAYS} วัน แก้ได้`}><ThaiDateInput className={FIELD} aria-label="กำหนดคืน" value={d.dueOn} min={d.loanedOn || undefined} max={d.loanedOn ? addDaysIso(d.loanedOn, LOAN_DAYS) : undefined} onChange={(e) => set({ dueOn: e.target.value })} /></Field>
          </div>

          <section className="grid gap-2.5" aria-label="สินค้า">
            {phone ? (
              <>
                <p className="m-0 flex justify-between text-sm"><b className="text-text-secondary">สินค้า</b>{d.lines.length ? <span className="text-text-muted">{d.lines.length} รุ่น · ให้ยืม {qtyText(sumQty(d.lines.map((l) => l.qtyLent)))} แผ่น</span> : null}</p>
                {d.lines.length ? (
                  <ul className="m-0 list-none divide-y divide-border-subtle rounded-md border border-solid border-border p-0">
                    {d.lines.map((l, i) => {
                      const f = inputs(l, i);
                      return (
                        <li key={l.key} className="grid gap-2 px-4 py-3">
                          <div className="flex items-start justify-between gap-2"><span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{item(l)}{l.stockModelId ? <small className="block text-sm text-text-muted">ใน{place?.name} {has(l)} แผ่น</small> : null}</span>{f.drop}</div>
                          <div className="grid grid-cols-3 gap-2"><span className={LABEL_SM}>ขอยืม{f.ask}</span><span className={LABEL_SM}>ให้ยืม{f.lend}</span><span className={LABEL_SM}>ราคา{f.price}</span></div>
                          {f.note}
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
              </>
            ) : d.lines.length ? (
              <div className="-mx-5 overflow-x-auto">
                <table className={deskTable.table}>
                  <thead><tr><th className={th}>สินค้า</th><th className={cn(th, right)}>ใน{place?.name}</th><th className={cn(th, right)}>ขอยืม</th><th className={cn(th, right)}>ให้ยืม</th><th className={cn(th, right)}>ราคา/หน่วย</th><th className={th}>หมายเหตุ</th><th className={th} aria-label="ลบ" /></tr></thead>
                  <tbody>
                    {d.lines.map((l, i) => {
                      const f = inputs(l, i);
                      return <tr key={l.key}><td className={cn(td, 'min-w-36')}>{item(l)}</td><td className={cn(td, right, 'pt-4')}>{has(l)}</td><td className={cn(td, 'w-20')}>{f.ask}</td><td className={cn(td, 'w-20')}>{f.lend}</td><td className={cn(td, 'w-24')}>{f.price}</td><td className={cn(td, 'w-28')}>{f.note}</td><td className={cn(td, 'w-9 px-0')}>{f.drop}</td></tr>;
                    })}
                  </tbody>
                </table>
              </div>
            ) : null}
            <Button type="button" variant="secondary" className="justify-self-start mobile:w-full" disabled={!place} data-testid="loan-add" onClick={() => setPicking('model')}><Icon name="plus" size={16} />เพิ่มสินค้า</Button>
          </section>

          <TextField label="หมายเหตุท้ายใบ" maxLength={500} value={d.note} onChange={(v) => set({ note: v })} />
          {short.length ? (
            <StockAlert>
              {short.map((l) => <span key={l.key}>{name(l)} ใน{place.name} มี {qtyText(onHand(l.stockModelId))} แผ่น ให้ยืม {qtyText(l.qtyLent)} แผ่น</span>)}
              <span>ยังออกใบได้ ยอดใน{place.name}จะติดลบ {short.map((l) => (short.length > 1 ? `${name(l)} ` : '') + qtyText(Math.abs(left(l)))).join(' · ')} แผ่น</span>
            </StockAlert>
          ) : null}
          <SystemBox items={[
            stocked.length ? <>ตัด Stock ปัจจุบัน {qtyText(sumQty(stocked.map((l) => l.qtyLent)))} แผ่น จาก{place?.name}<br />{stocked.map((l) => `${name(l)} เหลือ ${left(l) === undefined ? '…' : qtyText(left(l))}`).join(' · ')}</> : null,
            typed.length ? `${typed.map((l) => l.description.trim()).join(', ')} พิมพ์ในใบ แต่ไม่ตัด Stock` : null,
            'ออกเลข GB และสร้างไฟล์ใบยืมให้พิมพ์',
            d.dueOn ? `แสดงใน ยืมอยู่ จนกว่าจะคืนครบ · เกินกำหนดหลัง ${formatThaiDate(d.dueOn)}` : null,
          ]} />
          <FormError>{problem ?? issue.error?.message}</FormError>
        </div>
      </Modal>
      {picking === 'job' ? <JobPicker use="loan" onPick={pickJob} onClose={() => setPicking(null)} /> : null}
      {picking === 'borrower' ? (
        <PickDialog title="เลือกพนักงานผู้ยืม" placeholder="ค้นหาชื่อพนักงาน" what="borrowers" load={(q) => api.goodsLoans.borrowers(q).then((r) => r.borrowers)}
          row={(b) => ({ key: b.id, title: b.name, sub: b.phone })} onClose={() => setPicking(null)}
          onPick={(b) => { setPicking(null); set({ borrower: b, borrowerPhone: b.phone ?? '' }); }} />
      ) : null}
      {picking === 'model' ? <ModelPicker place={place} onPick={pickModel} onTyped={(t) => addLine({ description: t })} onClose={() => setPicking(null)} /> : null}
    </>
  );
}
