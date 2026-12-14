/* Gives a confirmed tax invoice with no file (the ones imported from the 2569 register) its PDF. Number, amount and status stay. */
import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../../api/index.js';
import { queryKeys } from '../../../api/queryKeys.js';
import { Button } from '../../../components/common/Button.jsx';
import { DeskTag } from '../../../components/common/desk.jsx';
import { Icon } from '../../../components/common/Icon.jsx';
import { Modal } from '../../../components/common/Modal.jsx';
import { cn } from '../../../utils/cn.js';
import { formatMoney, formatThaiDate } from '../../../utils/format.js';
import { BuyerMismatchWarning } from './BuyerMismatchWarning.jsx';
import { MAX_UPLOAD_BYTES } from './deliveryRound.js';

/** One compared value: what the file says, or the recorded value when the file gave nothing to read. */
function compared(label, read, recorded, mismatch, differs, format = (v) => v) {
  if (read == null) return { label, value: recorded == null ? '-' : format(recorded), tone: 'neutral', result: 'อ่านไม่ได้' };
  if (recorded == null) return { label, value: format(read), tone: 'neutral', result: 'ยังไม่มีในระบบ' };
  return { label, value: format(read), tone: mismatch ? differs : 'ok', result: mismatch ? 'ไม่ตรง' : 'ตรงกัน' };
}

function CompareRows({ checked, invoice }) {
  const { read } = checked;
  const rows = [
    compared('เลขที่ใบกำกับ', read.invoiceNumber, invoice.number, checked.numberMismatch, 'bad'),
    compared('วันที่', read.invoiceDate, invoice.date, checked.dateMismatch, 'warn', formatThaiDate),
    compared('ยอดรวม รวม VAT', read.total, invoice.total, checked.totalMismatch, 'warn', formatMoney),
    ...(checked.buyerName ? [{ label: 'ผู้ซื้อ', value: checked.buyerName, tone: 'ok', result: 'ตรงกัน' }] : []),
  ];
  return (
    <dl className="m-0 overflow-hidden rounded-md border border-solid border-border" data-testid="attach-invoice-compare">
      {rows.map((r) => (
        <div key={r.label} className={cn('flex flex-wrap items-center gap-x-3 gap-y-0.5 border-0 border-t border-solid border-border-subtle px-3.5 py-2.5 first:border-t-0', r.tone === 'bad' && 'bg-danger-bg')}>
          <dt className="w-28 flex-none mobile:w-24 text-sm text-text-muted">{r.label}</dt>
          <dd className="m-0 flex min-w-0 flex-1 items-center justify-between gap-2">
            <b className="min-w-0 tabular-nums [overflow-wrap:anywhere]">{r.value}</b>
            <DeskTag tone={r.tone}>{r.result}</DeskTag>
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** `invoice`: the recorded { number, date, total }. `variant` and `className` style the opening button. */
export function AttachInvoiceFile({ roundId, ticketId, invoice, variant = 'text', className }) {
  const queryClient = useQueryClient();
  const picker = useRef(null);
  const [file, setFile] = useState(null);
  const refresh = () => Promise.all([
    queryKeys.deliveryRequests(ticketId), queryKeys.issuedInvoices(), queryKeys.ticketAttachments(ticketId), queryKeys.ticketDetail(ticketId),
  ].map((queryKey) => queryClient.invalidateQueries({ queryKey })));
  const check = useMutation({ mutationFn: (chosen) => api.deliveryRequests.checkInvoiceFile(roundId, chosen) });
  const attach = useMutation({
    mutationFn: (chosen) => api.deliveryRequests.attachInvoiceFile(roundId, chosen),
    onSuccess: () => { setFile(null); return refresh(); },
  });
  const tooBig = Boolean(file) && file.size > MAX_UPLOAD_BYTES;
  const pick = (chosen) => {
    attach.reset();
    check.reset();
    setFile(chosen);
    if (chosen.size <= MAX_UPLOAD_BYTES) check.mutate(chosen);
  };
  const checked = check.data;
  const wrongNumber = Boolean(checked?.numberMismatch);
  const ready = Boolean(checked) && !wrongNumber && !attach.isError;
  const error = tooBig ? 'ไฟล์มีขนาดใหญ่เกินไป (สูงสุด 10 MB)' : (attach.error ?? check.error)?.message;
  // After a refusal the refetch waits for the close: "this invoice has a file already" takes this component off the screen,
  // and the message would go with it.
  const close = () => {
    setFile(null);
    if (attach.isError || check.isError) refresh();
  };
  return (
    <>
      <input ref={picker} type="file" accept="application/pdf,.pdf" hidden data-testid={`attach-invoice-input-${roundId}`}
        onChange={(e) => { const chosen = e.target.files?.[0]; e.target.value = ''; if (chosen) pick(chosen); }} />
      <Button type="button" variant={variant} className={className} data-testid={`attach-invoice-${roundId}`} aria-label={`แนบไฟล์ใบกำกับ ${invoice.number}`}
        onClick={() => picker.current?.click()}>
        แนบไฟล์ใบกำกับ
      </Button>
      {file ? (
        <Modal title={`แนบไฟล์ใบกำกับ ${invoice.number}`} size="sm" closeLabel="ไม่แนบ" testId="attach-invoice-sheet" onClose={attach.isPending ? undefined : close}
          footer={(
            <>
              <Button type="button" variant="secondary" disabled={attach.isPending} onClick={close}>ไม่แนบ</Button>
              {ready || check.isPending ? (
                <Button type="button" variant="primary" className="min-h-11" data-testid="attach-invoice-go" disabled={!ready || attach.isPending} onClick={() => attach.mutate(file)}>
                  {attach.isPending ? 'กำลังแนบไฟล์…' : 'แนบไฟล์'}
                </Button>
              ) : (
                <Button type="button" variant="primary" className="min-h-11" data-testid="attach-invoice-other" onClick={() => picker.current?.click()}>เลือกไฟล์อื่น</Button>
              )}
            </>
          )}>
          <div className="grid gap-3">
            <div className="flex items-center gap-2.5 rounded-md border border-solid border-border-subtle px-3.5 py-2.5">
              <Icon name="fileText" size={20} className="flex-none text-text-muted" />
              <span className="grid min-w-0"><b className="[overflow-wrap:anywhere]">{file.name}</b><small className="text-xs text-text-muted">{Math.max(1, Math.round(file.size / 1024)).toLocaleString('en-US')} KB</small></span>
            </div>
            {check.isPending ? <p role="status" className="m-0 text-sm text-text-secondary">กำลังอ่านไฟล์…</p> : null}
            {checked ? (
              <>
                <p className="m-0 text-sm text-text-secondary">เทียบไฟล์กับใบกำกับที่บันทึกไว้</p>
                <CompareRows checked={checked} invoice={invoice} />
                <BuyerMismatchWarning mismatch={checked.buyerMismatch} />
              </>
            ) : null}
            {wrongNumber ? (
              <div role="alert" className="rounded-md bg-danger-bg px-3.5 py-2.5 text-sm text-danger-dark" data-testid="attach-invoice-wrong">
                <b className="block">ไฟล์นี้เป็นใบกำกับ {checked.read.invoiceNumber} ไม่ใช่ {invoice.number}</b>
                เลือกไฟล์ที่ตรงกับใบกำกับนี้
              </div>
            ) : null}
            {checked && !checked.read.invoiceNumber ? (
              <p role="status" className="m-0 rounded-md bg-warning-bg px-3.5 py-2.5 text-sm text-warning-dark">อ่านเลขที่จากไฟล์ไม่ได้ ตรวจว่าเป็นใบกำกับ {invoice.number} ก่อนแนบ</p>
            ) : null}
            {error ? <p role="alert" className="m-0 text-sm text-danger">{error}</p> : null}
            {ready ? <small className="text-xs text-text-muted">แนบเฉพาะไฟล์ PDF เลขที่และยอดคงเดิม</small> : null}
          </div>
        </Modal>
      ) : null}
    </>
  );
}
