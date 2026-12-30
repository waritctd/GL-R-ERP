/* Hallmark · genre: modern-minimal · macrostructure: Feature Stack · tone: utilitarian · theme: project system (Sarabun + indigo, owner-locked) · redesign */
/* Hallmark · pre-emit critique: P4 H4 E4 S4 R4 V4 (rendered at 375/1280 and scroll-width checked at 320/375/414/768; Feature Stack's sticky pane collapses to one column at <=1040px with money first) */
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { ConfirmDialog } from '../../components/common/ConfirmDialog.jsx';
import { FormField } from '../../components/common/FormField.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { OverflowMenu } from '../../components/common/OverflowMenu.jsx';
import { PHONE_BTN, PHONE_PAD, PhoneCard, PhoneRow, PhoneSection, PhoneStack } from '../../components/common/phone.jsx';
import { PhoneActionBar, PhoneHeader } from '../../components/layout/PhoneShell.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { cn } from '../../utils/cn.js';
import { dealStageLabel, formatBangkokTime, formatThaiDate } from '../../utils/format.js';
import { InvoiceFromDealForm } from '../commissions/InvoiceFromDealForm.jsx';
import { emptyInvoiceForm, prepareInvoiceAttachment, toCreateFromDealPayload } from '../commissions/invoiceFromDeal.js';
import { DeliveryRoundsPanel } from '../tickets/delivery/DeliveryRoundsPanel.jsx';
import { OrderSwitcher, useProjectOrders } from '../tickets/OrderSwitcher.jsx';
import { findStage, stageIndexIn, useStageCatalog } from '../tickets/stageCatalog.js';
import {
  RecordPaymentModal, RevokeCloseModal, StageModal,
} from './FinanceActionModals.jsx';
import { MilestoneSections, money, vatCaption } from './FinanceMilestoneSections.jsx';
import { ExpressDocuments } from './ExpressDocuments.jsx';
import { round2 } from '../quotations/quotationMeta.js';
import { orderActions, pickPrimaryAction, recordPaymentForShortSlips } from './financeDealActions.js';
import { PhoneDealHero, PhoneMoneyBand, PhoneSteps } from './FinanceDealPhone.jsx';
import { ReceiptsPanel } from './ReceiptsPanel.jsx';
import { ReversePaymentModal } from './ReversePaymentModal.jsx';
import { hasNoDeposit } from './moneyMilestone.js';
import { paymentPrefill } from './paymentPrefill.js';
import { hasPaymentStatusWords, paymentStatusWords } from './paymentReversal.js';
import { paymentDueBasisText } from './paymentDueText.js';
import { CreditNotes } from '../creditNotes/CreditNotes.jsx';
import { SlipPicker, TicketSlips, useSlips } from '../paymentSlips/PaymentSlips.jsx';
import { canRecordMoney } from '../../app/permissions.js';
import { invalidateDealDocuments } from '../documentChain/documentChain.js';

const ACTION_LABEL = {
  FINAL_PAYMENT: 'รับชำระส่วนที่เหลือ',
  RECORD_PAYMENT: 'บันทึกรับชำระ',
  CONFIRM_CLOSE: 'ยืนยันพร้อมปิดงาน',
  RECORD_INVOICE: 'บันทึกใบกำกับ',
  UPDATE_STAGE: 'แก้ไขสถานะ',
  REVOKE_CLOSE_CONFIRM: 'ยกเลิกการยืนยันปิดงาน',
  EDIT_DEPOSIT_AMOUNT: 'ปรับยอดรับเงิน',
};

// The stages account may write (DealStage.ACCOUNT_TARGET_STAGES) — only used to label the choices in
// the UPDATE_STAGE form (only those AHEAD of the deal are offered — account never moves a stage back);
// the server decides whether the move is accepted.
const MONEY_STAGE_OPTIONS = ['DEPOSIT_RECEIVED', 'CLOSED_PAID'];

function Bone({ className }) {
  return <span aria-hidden="true" className={cn('block rounded-md bg-surface-muted motion-safe:animate-pulse', className)} />;
}

function PageSkeleton() {
  return (
    <div
      className="grid w-full min-w-0 max-w-[1200px] items-start gap-x-6 gap-y-4 grid-cols-[minmax(17rem,21rem)_minmax(0,1fr)] nav-drawer:grid-cols-[minmax(0,1fr)]"
      aria-busy="true" aria-label="กำลังโหลดงาน"
    >
      <div className="grid gap-4 rounded-md border border-border bg-surface p-5 mobile:p-4">
        <Bone className="h-4 w-24" />
        <Bone className="h-6 w-2/3" />
        <Bone className="h-4 w-1/2" />
        <Bone className="mt-2 h-10 w-full" />
        <Bone className="h-4 w-full" />
        <Bone className="h-4 w-5/6" />
      </div>
      <div className="grid min-w-0 gap-px rounded-md border border-border bg-border">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="grid gap-3 bg-surface p-5 mobile:p-4">
            <div className="flex items-center gap-3">
              <Bone className="size-6 !rounded-pill" />
              <Bone className="h-5 w-1/3" />
            </div>
            {i < 2 ? <><Bone className="h-4 w-full" /><Bone className="h-4 w-5/6" /></> : null}
          </div>
        ))}
      </div>
    </div>
  );
}

// Sales Support (a money recorder who is not account) comes from เอกสารขาย › การเงิน and has no งานการเงิน worklist.
const BACK_TO_SALES_FINANCE = { to: '/quotations?view=finance', label: 'เอกสารขาย' };
const BACK_TO_WORKLIST = { to: '/finance', label: 'งานการเงิน' };
const backFor = (user) => (canRecordMoney(user) && user.role !== 'account' ? BACK_TO_SALES_FINANCE : BACK_TO_WORKLIST);

function BackLink({ children, to = '/finance' }) {
  return (
    <Link to={to} className="inline-flex min-h-11 items-center gap-1 self-start whitespace-nowrap text-sm font-bold text-link hover:underline">
      <Icon name="chevronLeft" size={16} />
      {children ?? 'งานการเงิน'}
    </Link>
  );
}

// ?slip=<id> from เอกสารขาย › การเงิน: choose that waiting slip and open the leading incoming money action, once, then
// drop the param so a reload does not reopen it. A slip too small to close the job opens บันทึกรับชำระ instead.
function OpenSlipOnce({ ticketId, slipId, actions, outstanding, onOpen }) {
  const [, setSearch] = useSearchParams();
  const slips = useSlips({ ticketId, status: 'PENDING' });
  const done = useRef(false);
  useEffect(() => {
    if (done.current || slips.isLoading) return;
    done.current = true;
    const slip = (slips.data ?? []).find((s) => String(s.id) === slipId);
    const first = (list, ...names) => names.map((k) => list.find((a) => a.action === k)).find(Boolean);
    // Spec 0038 AC-7: the slip's own type leads when the job offers it; an older slip behaves as before.
    const goods = actions.filter((a) => a.action !== 'DEPOSIT_PAID');
    const byKind = slip?.moneyKind === 'DEPOSIT' ? first(actions, 'DEPOSIT_PAID')
      : slip?.moneyKind === 'BALANCE' ? recordPaymentForShortSlips(goods, [slip], outstanding) ?? first(goods, 'FINAL_PAYMENT', 'RECORD_PAYMENT') : null;
    const action = byKind ?? (slip && recordPaymentForShortSlips(actions, [slip], outstanding))
      ?? first(actions, 'DEPOSIT_PAID', 'FINAL_PAYMENT', 'RECORD_PAYMENT');
    if (slip && action) onOpen(slip, action);
    setSearch((prev) => { const next = new URLSearchParams(prev); next.delete('slip'); return next; }, { replace: true });
  });
  return null;
}

function BlockedState({ title, description, icon, back = BACK_TO_WORKLIST }) {
  return (
    <div className="grid max-w-[520px] gap-3 py-8">
      <Icon name={icon} size={30} className="text-text-muted" />
      <h1 className="m-0 text-xl font-extrabold text-text">{title}</h1>
      <p className="m-0 text-sm text-text-muted">{description}</p>
      <BackLink to={back.to}>{`กลับไป${back.label}`}</BackLink>
    </div>
  );
}

function MoneyBand({ deal }) {
  const m = deal.money;
  const caption = vatCaption(m.amountVatBasis);
  // Derived from the payable quotation's terms + the delivery date (server-side); nothing is invented here.
  const basisText = paymentDueBasisText(m.paymentDueBasis, m.paymentDueCreditDays);
  let dueText = null;
  if (m.paymentDueDate) dueText = `ครบกำหนด ${formatThaiDate(m.paymentDueDate)}${basisText ? ` · ${basisText}` : ''}`;
  else if (basisText) dueText = 'ยังไม่ถึงกำหนด — รอส่งมอบ';
  const row = 'flex min-w-0 items-baseline justify-between gap-3';
  return (
    <div role="group" aria-label="สรุปยอดเงิน" className="grid gap-4 border-t border-border pt-4">
      <div className="grid min-w-0 gap-1">
        <span className="text-sm font-bold text-text">คงค้าง</span>
        <span className={cn('text-4xl font-extrabold leading-tight tabular-nums [overflow-wrap:anywhere]', m.overdue ? 'text-danger' : 'text-text')}>
          {money(m.amountOutstanding)}
        </span>
      </div>
      <div className="grid gap-1.5">
        <div className={row}>
          <span className="text-sm font-bold text-text-secondary">ยอดที่ต้องชำระ</span>
          <span className="text-right text-md font-bold tabular-nums text-text [overflow-wrap:anywhere]">{money(m.amountPayable)}</span>
        </div>
        <div className={row}>
          <span className="text-sm font-bold text-text-secondary">รับแล้ว</span>
          <span className="text-right text-md font-bold tabular-nums text-text [overflow-wrap:anywhere]">{money(m.amountPaid)}</span>
        </div>
        {hasPaymentStatusWords(m.paymentStatus) ? (
          <div className={row}>
            <span className="text-sm font-bold text-text-secondary">สถานะเงิน</span>
            <span className="text-right text-md font-bold text-text">{paymentStatusWords(m.paymentStatus)}</span>
          </div>
        ) : null}
      </div>
      {caption || dueText || m.overdue || m.closeConfirmedAt ? (
        <p className="m-0 grid gap-1 rounded-md bg-surface-muted px-3 py-2.5 text-sm text-text-muted">
          {caption ? <span>{caption}</span> : null}
          {dueText ? <span className="[overflow-wrap:anywhere]">{dueText}</span> : null}
          {m.overdue ? (
            <span className="inline-flex items-center gap-1 font-bold text-danger">
              <Icon name="triangleAlert" size={14} />
              <span>เกินกำหนดชำระ</span>
            </span>
          ) : null}
          {m.closeConfirmedAt ? (
            <span className="inline-flex items-center gap-1 font-bold text-success">
              <Icon name="check" size={14} />
              <span>{`ยืนยันพร้อมปิดงานแล้ว ${formatThaiDate(m.closeConfirmedAt)}`}</span>
            </span>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}

const DOCUMENT_KIND_LABEL = {
  QUOTATION: 'ใบเสนอราคา',
  DEPOSIT_NOTICE: 'ใบแจ้งยอด',
  REMAINING_INVOICE: 'ใบแจ้งหนี้ส่วนที่เหลือ',
  DELIVERY_ROUND: 'ใบกำกับภาษี',
};

// Spec 0014: the name on each document, so accounting can match payments and tax invoices to the right party.
function DocumentNames({ names, className }) {
  return (
    <ul aria-label="ชื่อบนเอกสาร" className={cn('m-0 grid list-none divide-y divide-border p-0', className)}>
      {names.map((n) => (
        <li key={`${n.kind}-${n.label}`} className="grid min-w-0 gap-0.5 py-2 first:pt-0 last:pb-0 [overflow-wrap:anywhere]">
          <span className="text-sm text-text-muted">{`${DOCUMENT_KIND_LABEL[n.kind] ?? n.kind} ${n.label}`}</span>
          <span className="text-sm font-bold text-text">{n.name}</span>
          {n.differsFromDeal ? (
            <span className="inline-flex items-center gap-1 text-sm font-bold text-warning">
              <Icon name="triangleAlert" size={14} />
              <span>ต่างจากลูกค้าของงาน</span>
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

// `canPost`: only account/ceo may write a note (FinanceDealService.ALLOWED_ROLES). A read-only reader (sales manager or read-all grant)
// sees the notes but no box: the server returns no actions and refuses the POST.
function CommentsSection({ deal, onPosted, canPost }) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const mutation = useMutation({
    mutationFn: (message) => api.finance.addComment(deal.id, { message }),
    onSuccess: (response) => {
      setText('');
      setError('');
      onPosted(response.deal);
    },
    onError: (err) => setError(err.message || 'ส่งบันทึกไม่สำเร็จ'),
  });
  const empty = text.trim().length === 0;
  const isMobile = useIsMobile();
  if (isMobile) {
    // Board M73: the notes as rows (author, message · date), then the field and a full-width send.
    return (
      <PhoneSection title="บันทึกถึงฝ่ายขาย" meta={deal.comments.length ? `${deal.comments.length} รายการ` : null}>
        {deal.comments.length ? (
          <PhoneCard>
            {deal.comments.map((c) => (
              <PhoneRow key={c.id} title={c.authorName ?? '—'} lines={[`${c.message} · ${formatThaiDate(c.createdAt)}`]} />
            ))}
          </PhoneCard>
        ) : <p className="m-0 px-1 text-md text-text-muted">ยังไม่มีบันทึก</p>}
        {canPost ? (
          <>
            <FormField label="ข้อความถึงฝ่ายขาย" htmlFor="fin-comment-text" error={error} hint={empty ? 'พิมพ์ข้อความก่อนจึงจะส่งบันทึกได้' : undefined}>
              <textarea id="fin-comment-text" rows={3} placeholder="พิมพ์ข้อความ" value={text} onChange={(e) => { setText(e.target.value); setError(''); }} />
            </FormField>
            <Button type="button" variant="secondary" className={PHONE_BTN} disabled={empty} loading={mutation.isPending}
              onClick={() => { if (!empty && !mutation.isPending) mutation.mutate(text.trim()); }}>
              ส่งบันทึก
            </Button>
          </>
        ) : null}
      </PhoneSection>
    );
  }
  return (
    <section aria-labelledby="fin-comments-title" className="grid gap-3 rounded-md border border-border bg-surface p-5 mobile:p-4">
      <h2 id="fin-comments-title" className="m-0 text-lg font-extrabold text-text">บันทึกถึงฝ่ายขาย</h2>
      {deal.comments.length ? (
        <ul className="m-0 grid list-none divide-y divide-border p-0">
          {deal.comments.map((c) => (
            <li key={c.id} className="grid gap-0.5 py-2.5">
              <span className="flex flex-wrap items-baseline gap-x-2 text-sm text-text-muted">
                <strong className="font-bold text-text">{c.authorName ?? '—'}</strong>
                <span className="tabular-nums">{`${formatThaiDate(c.createdAt)} ${formatBangkokTime(c.createdAt)}`}</span>
              </span>
              <span className="whitespace-pre-wrap text-sm text-text [overflow-wrap:anywhere]">{c.message}</span>
            </li>
          ))}
        </ul>
      ) : <p className="m-0 text-sm text-text-muted">ยังไม่มีบันทึก</p>}
      {canPost ? (
      <div className="grid max-w-[640px] gap-2.5">
        <FormField
          label="ข้อความถึงฝ่ายขาย" htmlFor="fin-comment-text" error={error}
          hint={empty ? 'พิมพ์ข้อความก่อนจึงจะส่งบันทึกได้' : undefined}
        >
          <textarea id="fin-comment-text" rows={3} value={text} onChange={(e) => { setText(e.target.value); setError(''); }} />
        </FormField>
        <Button
          type="button" className="justify-self-start whitespace-nowrap pointer-coarse:min-h-11" disabled={empty} loading={mutation.isPending}
          onClick={() => { if (!empty && !mutation.isPending) mutation.mutate(text.trim()); }}
        >
          ส่งบันทึก
        </Button>
      </div>
      ) : null}
    </section>
  );
}

/** /finance/deals/:id — one deal as finance sees it. Presentation only — the server enforces every gate. */
export function FinanceDealPage({ user, showToast }) {
  const { id } = useParams();
  const [search] = useSearchParams();
  const slipParam = search.get('slip');
  const queryClient = useQueryClient();
  const { catalog } = useStageCatalog();
  const isMobile = useIsMobile();
  const key = queryKeys.financeDeal(id);
  const [flow, setFlow] = useState(null);
  const [flowError, setFlowError] = useState('');
  // ยืนยันรับมัดจำ / แก้ยอดรับมัดจำ: what actually came in, prefilled with the notice's total or the confirmed amount
  const [receivedAmount, setReceivedAmount] = useState('');
  // ปรับยอดรับเงิน that splits the transfer: why, and optionally which tax invoice the goods part paid.
  const [splitReason, setSplitReason] = useState('');
  const [splitInvoice, setSplitInvoice] = useState('');
  // The waiting slip the money is recorded from (spec 0006).
  const [slip, setSlip] = useState(null);
  // Review H1: the server refused a hand-typed receipt that may already be on the deal from an Express upload
  // (409 POSSIBLE_DUPLICATE). Holds { call, expressDocNo } until account answers.
  const [possibleDuplicate, setPossibleDuplicate] = useState(null);
  const [downloadError, setDownloadError] = useState('');
  const [reversing, setReversing] = useState(null); // the receipt whose ยกเลิกการรับเงิน dialog is open
  const [invoiceForm, setInvoiceForm] = useState(null); // RECORD_INVOICE form state while it is open
  const [invoiceFileKey, setInvoiceFileKey] = useState(0);

  // The Express-fallback header on the payment modal follows app.receipts.express-upload.enabled — read the same
  // way the nav and the upload card do. Account-only endpoint: any other role just gets no flag.
  const expressQuery = useQuery({
    queryKey: queryKeys.receiptImportLatest(),
    queryFn: () => api.receiptImports.latest(),
    enabled: user?.role === 'account',
    retry: false,
  });

  const expressUploadEnabled = expressQuery.data?.uploadEnabled === true;

  const dealQuery = useQuery({
    queryKey: key,
    queryFn: () => api.finance.getDeal(id),
    retry: false,
  });

  // The project's orders: each add-on is its own deal, so the chips below the header link to the sibling finance pages.
  const ordersQuery = useProjectOrders(id, Boolean(dealQuery.data?.deal));

  function applyDeal(deal) {
    queryClient.setQueryData(key, { deal });
    // The worklist, the ticket lists and the dashboard counts all derive from money state.
    queryClient.invalidateQueries({ queryKey: ['tickets'] });
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboardSummary() });
    queryClient.invalidateQueries({ queryKey: queryKeys.notifications() });
    queryClient.invalidateQueries({ queryKey: ['payment-slips'] });
    // ยืนยันรับมัดจำ / รับชำระ move the document chain (deposit received, the remaining invoice unlocking): the deal
    // page's เงิน tab and the quotation page's chain card read those keys.
    if (deal?.id != null) invalidateDealDocuments(queryClient, deal.id);
  }

  // The deal updates at once from the response, but the cached slip lists wait for the refetch: without this a slip
  // just used is still offered in that gap, and the backend answers 409.
  function markSlipUsed(ticketId, slipId) {
    queryClient.setQueryData(queryKeys.paymentSlips({ ticketId, status: 'PENDING' }),
      (slips) => slips?.filter((s) => s.id !== slipId));
    queryClient.setQueryData(queryKeys.paymentSlips({ ticketId }),
      (slips) => slips?.map((s) => (s.id === slipId ? { ...s, status: 'CONFIRMED' } : s)));
  }

  const actionMutation = useMutation({
    mutationFn: ({ call, options }) => (options ? call(options) : call()),
    onSuccess: (response, { done, usedSlipId }) => {
      if (usedSlipId != null) markSlipUsed(response.deal.id, usedSlipId);
      applyDeal(response.deal);
      if (done) showToast?.('success', done);
      setFlow(null);
      setFlowError('');
      setPossibleDuplicate(null);
    },
    onError: (err, { call, refetchOnConflict, usedSlipId }) => {
      if (err?.status === 409 && err?.details?.code === 'POSSIBLE_DUPLICATE') {
        setFlowError('');
        setPossibleDuplicate({ call, usedSlipId, expressDocNo: err.details.expressDocNo });
        return;
      }
      setFlowError(err.message || 'ดำเนินการไม่สำเร็จ');
      // The slip may have been withdrawn or used since the dialog opened: refetch and pick again.
      if (err?.status === 409) {
        setSlip(null);
        queryClient.invalidateQueries({ queryKey: ['payment-slips'] });
        // The named tax invoice may have been voided since the page loaded: reload the choices.
        if (refetchOnConflict) queryClient.invalidateQueries({ queryKey: key });
      }
    },
  });
  // RECORD_INVOICE: the existing POST /api/commissions/from-deal (account only), then the deal is re-read so
  // milestone 5 shows the recorded invoice and the action disappears. Not a finance endpoint: no new write API.
  const invoiceMutation = useMutation({
    mutationFn: async ({ ticketId, form }) => {
      const invoiceAttachment = await prepareInvoiceAttachment(form.invoiceAttachment);
      return api.commissions.createFromDeal(toCreateFromDealPayload(ticketId, form, invoiceAttachment));
    },
    onSuccess: async () => {
      setFlow(null);
      setInvoiceForm(null);
      setFlowError('');
      queryClient.invalidateQueries({ queryKey: ['tickets'] });
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboardSummary() });
      queryClient.invalidateQueries({ queryKey: ['payroll'] });
      await queryClient.invalidateQueries({ queryKey: key });
    },
    onError: (err) => setFlowError(err.message || 'บันทึกใบกำกับไม่สำเร็จ'),
  });
  const busy = actionMutation.isPending;

  // The waiting slips decide which money action leads; only worth reading when both are on offer. Number(id): the same
  // cache entry SlipPicker reads with deal.id.
  const loadedActions = dealQuery.data?.deal?.availableActions ?? [];
  const waitingSlips = useSlips(
    { ticketId: Number(id), status: 'PENDING' },
    ['FINAL_PAYMENT', 'RECORD_PAYMENT'].every((k) => loadedActions.some((a) => a.action === k)),
  );

  if (dealQuery.isLoading) return <PageSkeleton />;

  if (dealQuery.error) {
    const status = dealQuery.error.status;
    if (status === 403) {
      return <BlockedState icon="lock" title="ไม่มีสิทธิ์เข้าถึงงานนี้" description="งานนี้อยู่นอกขอบเขตของฝ่ายบัญชี" back={backFor(user)} />;
    }
    if (status === 404) {
      return <BlockedState icon="search" title="ไม่พบงานนี้" description="งานอาจถูกลบไป หรือเลขที่ในลิงก์ไม่ถูกต้อง" back={backFor(user)} />;
    }
    return (
      <div className="grid max-w-[520px] gap-3 py-8">
        <p role="alert" className="m-0 flex items-start gap-2 text-sm font-bold text-danger">
          <Icon name="triangleAlert" size={16} className="mt-0.5 shrink-0" />
          <span>{dealQuery.error.message || 'โหลดงานไม่สำเร็จ'}</span>
        </p>
        <Button type="button" variant="secondary" className="justify-self-start whitespace-nowrap" onClick={() => dealQuery.refetch()}>ลองอีกครั้ง</Button>
        <BackLink to={backFor(user).to}>{backFor(user).label}</BackLink>
      </div>
    );
  }

  const deal = dealQuery.data.deal;
  const stage = findStage(catalog, deal.salesStage);
  const stageText = dealStageLabel(deal.salesStage).label;
  const stageCode = stage?.businessCode ?? null;

  // Billing (ตั้งค่าการวางบิล) is out of scope for the finance page: never offered, whatever the server lists.
  const offered = (deal.availableActions ?? []).filter((a) => a.action !== 'SET_BILLING');
  const actions = orderActions(offered);
  const pendingSlips = waitingSlips.isError ? [] : waitingSlips.data ?? [];
  const shortSlipLead = recordPaymentForShortSlips(offered, pendingSlips, deal.money.amountOutstanding);
  const primary = shortSlipLead ?? pickPrimaryAction(offered);
  const shortSlipHint = !shortSlipLead ? null : pendingSlips.length > 1
    ? 'สลิปแต่ละใบไม่พอกับยอดคงค้าง ให้บันทึกทีละใบ'
    : 'ยอดในสลิปไม่พอกับยอดคงค้าง ให้บันทึกตามยอดในสลิป';

  function actionLabel(a) {
    if (a.action === 'ADVANCE_STAGE') {
      const target = findStage(catalog, a.targetStage)?.businessCode ?? dealStageLabel(a.targetStage).label;
      return `เลื่อนไปขั้น ${target}`;
    }
    if (a.action === 'DEPOSIT_PAID') return depositLabel;
    return ACTION_LABEL[a.action] ?? a.label;
  }

  function startAction(a) {
    setFlowError('');
    if (a.action === 'RECORD_INVOICE') {
      // ex-VAT default (the invoice is raised before VAT); fall back to the payable only for an older payload.
      const gross = deal.money.amountPayable;
      setInvoiceForm(emptyInvoiceForm(gross != null ? String(gross) : ''));
      setInvoiceFileKey((k) => k + 1);
    }
    if (a.action === 'DEPOSIT_PAID') setReceivedAmount(noticeTotal != null ? noticeTotal.toFixed(2) : '');
    if (a.action === 'EDIT_DEPOSIT_AMOUNT') setReceivedAmount(confirmedDeposit != null ? Number(confirmedDeposit.amount).toFixed(2) : '');
    setSlip(null);
    setSplitReason('');
    // Correcting a split keeps the invoice it named (TicketService writes it into the note), unless changed here.
    const named = a.action === 'EDIT_DEPOSIT_AMOUNT'
      ? (deal.issuedInvoices ?? []).find((i) => splitReceipt?.note?.includes(`ค่าสินค้า ${i.number} ·`)) : null;
    setSplitInvoice(named ? String(named.deliveryRequestId) : '');
    setFlow({ action: a });
  }

  // The notice ยืนยันรับมัดจำ records against (TicketRepository#latestIssuedDepositNotice: version, then id, newest).
  const noticeTotal = [...(deal.documents?.depositNotices ?? [])]
    .filter((d) => d.status === 'ISSUED')
    .sort((x, y) => (y.version ?? 0) - (x.version ?? 0) || y.id - x.id)[0]?.totalPayable ?? null;
  // A 100% notice collects the whole price, so the button must not call it a deposit (±1 baht rounding).
  const fullPay = noticeTotal != null && Number(deal.money.amountPayable) > 0
    && Number(noticeTotal) >= Number(deal.money.amountPayable) - 1;
  const depositLabel = fullPay ? 'ยืนยันรับเงินเต็มจำนวน' : 'ยืนยันรับมัดจำ';
  // The receipt แก้ยอดรับมัดจำ corrects (TicketRepository#editableDepositReceipt: the latest typed ยืนยันรับมัดจำ one).
  const confirmedDeposit = (deal.money.payments ?? [])
    .filter((p) => p.kind === 'DEPOSIT' && p.source === 'MANUAL' && (p.note ?? '').startsWith('ยืนยันรับมัดจำ'))
    .sort((x, y) => y.id - x.id)[0] ?? null;
  const received = round2(Number(receivedAmount));
  // Any amount above 0 (Ploy 12-01): a wrong one is corrected with แก้ยอดรับมัดจำ.
  const receivedValid = receivedAmount.trim() !== '' && received > 0;
  // TicketService#editDepositAmount: a cut that would leave a fully paid job short is saved only as a split; once split,
  // a raise takes money back out of the goods receipt.
  const oldDeposit = Number(confirmedDeposit?.amount);
  const splitReceipt = confirmedDeposit == null ? null
    : (deal.money.payments ?? []).filter((p) => p.splitFromReceiptId === confirmedDeposit.id).sort((x, y) => y.id - x.id)[0] ?? null;
  const oldGoods = Number(splitReceipt?.amount ?? 0);
  const editingPaid = flow?.action?.action === 'EDIT_DEPOSIT_AMOUNT' && deal.money.paymentStatus === 'FULLY_PAID' && receivedValid;
  const lowering = editingPaid && received < oldDeposit
    && round2(Number(deal.money.amountPaid) - oldDeposit + received) < round2(Number(deal.money.amountPayable));
  const raising = editingPaid && splitReceipt != null && received > oldDeposit;
  const splitting = lowering || raising;
  const goodsAmount = splitting ? Math.max(0, round2(oldGoods + oldDeposit - received)) : 0;
  const removingSplit = splitting && goodsAmount === 0;
  // A raise past the goods part brings in new money, so the total does change.
  const totalKept = lowering || round2(received - oldDeposit) <= oldGoods;
  const baht = (value) => value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const issuedInvoices = deal.issuedInvoices ?? [];
  // A voided invoice drops out of the list on reload: never send a choice the select no longer shows.
  const pickedInvoice = issuedInvoices.find((i) => String(i.deliveryRequestId) === splitInvoice);
  const splitBlock = splitting ? (
    <div className="grid gap-3">
      <div className="grid gap-1 rounded-md border border-warning-border bg-warning-bg-soft p-3 text-sm">
        <b>แบ่งเป็นมัดจำและค่าสินค้า</b>
        <span>{lowering
          ? `งานนี้ชำระครบแล้ว ยอดมัดจำลดลง ${baht(round2(oldDeposit - received))} บาท ระบบจะบันทึกส่วนต่างเป็นรับชำระส่วนที่เหลือ (ค่าสินค้า) ในขั้นตอนเดียวกัน`
          : removingSplit
            ? `ยกเลิกการแบ่งยอด รายการรับชำระส่วนที่เหลือ (แบ่งจากมัดจำ) ${baht(oldGoods)} บาท จะรวมกลับเป็นมัดจำ`
            : `ยอดมัดจำเพิ่มขึ้น ${baht(round2(received - oldDeposit))} บาท ระบบจะหักออกจากรับชำระส่วนที่เหลือ (ค่าสินค้า) ที่แบ่งไว้ ยอดรับรวมคงเดิม`}</span>
      </div>
      <dl className="m-0 grid gap-1 text-sm">
        {[['รับมัดจำ', received], ['รับส่วนที่เหลือ (ค่าสินค้า)', goodsAmount], ['รวมรับจากการโอนครั้งนี้', round2(oldDeposit + oldGoods)]].map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3">
            <dt>{label}</dt>
            <dd className="m-0 font-bold tabular-nums">{baht(value)}</dd>
          </div>
        ))}
      </dl>
      {totalKept ? <p className="m-0 text-xs text-text-muted">ยอดรับรวมและสถานะ ชำระครบแล้ว คงเดิม</p> : null}
      {issuedInvoices.length > 0 && goodsAmount > 0 ? (
        <FormField label={<>ค่าสินค้าตามใบกำกับ <span className="font-normal text-text-muted">ไม่บังคับ</span></>}
          htmlFor="fin-split-invoice" hint="เลือกได้เฉพาะใบกำกับที่ออกแล้วของงานนี้">
          <select id="fin-split-invoice" value={pickedInvoice ? splitInvoice : ''}
            onChange={(e) => { setSplitInvoice(e.target.value); setFlowError(''); }}>
            <option value="">ไม่ระบุ</option>
            {issuedInvoices.map((i) => (
              <option key={i.deliveryRequestId} value={i.deliveryRequestId}>{`${i.number} · ${baht(Number(i.total))} บาท`}</option>
            ))}
          </select>
        </FormField>
      ) : null}
      <FormField label="เหตุผล" htmlFor="fin-split-reason" required error={splitReason.trim() ? undefined : 'จำเป็นต้องกรอก'}>
        <textarea id="fin-split-reason" rows={3} maxLength={300} value={splitReason}
          onChange={(e) => { setSplitReason(e.target.value); setFlowError(''); }} />
      </FormField>
    </div>
  ) : null;
  const receivedField = (hint, label = 'ยอดที่รับจริง (บาท)') => (
    // Said on the label: someone once typed the before-VAT figure.
    <FormField label={<>{label} <span className="font-normal text-text-muted">รวม VAT แล้ว</span></>} htmlFor="fin-deposit-received"
      error={receivedValid ? undefined : 'กรอกยอดที่รับจริง มากกว่า 0'} hint={receivedValid ? hint : undefined}>
      <input id="fin-deposit-received" type="text" inputMode="decimal" value={receivedAmount}
        onChange={(e) => { setReceivedAmount(e.target.value.replace(/[^0-9.]/g, '')); setFlowError(''); }} />
    </FormField>
  );

  const revoke = isMobile ? actions.find((a) => a.action === 'REVOKE_CLOSE_CONFIRM') : null;
  const overflowItems = actions
    .filter((a) => a !== primary && a !== revoke)
    .map((a) => ({ key: a.action + (a.targetStage ?? ''), label: actionLabel(a), onSelect: () => startAction(a) }));

  function run(call, extra) {
    if (busy) return;
    actionMutation.mutate({ call, ...extra });
  }

  // Picking a slip fills ยอดที่รับจริง with what the slip says; account may still correct it.
  const pickSlip = (next) => {
    setSlip(next);
    setFlowError('');
    if (flow?.action?.action === 'DEPOSIT_PAID' && next) setReceivedAmount(Number(next.amount).toFixed(2));
  };
  const needsSlip = flow?.action?.action === 'DEPOSIT_PAID'
    || (flow?.action?.action === 'FINAL_PAYMENT' && Number(deal.money.amountOutstanding) > 0);
  // The slip follows the money (PaymentSlipService): when the two differ the dialog shows both before account confirms.
  const slipVsReceived = (picked, receivedValue, valid) => (picked && valid && Math.abs(Number(picked.amount) - receivedValue) >= 0.005 ? (
    <div data-testid="slip-vs-received" className="grid gap-2 rounded-md border border-warning-border bg-warning-bg-soft p-3 text-sm">
      <div className="grid grid-cols-2 gap-3">
        <span className="grid"><small className="text-text-muted">ยอดในสลิป (เซลแจ้ง)</small><b className="tabular-nums">{money(picked.amount)}</b></span>
        <span className="grid"><small className="text-text-muted">ยอดที่รับจริง</small><b className="tabular-nums">{money(receivedValue)}</b></span>
      </div>
      <span className="font-bold text-warning-dark">เมื่อยืนยัน สลิปจะแสดงยอดที่รับจริง และเก็บยอดที่เซลแจ้งไว้ดูภายหลัง</span>
    </div>
  ) : null);
  const slipPicker = (amountDue) => <SlipPicker ticketId={deal.id} value={slip?.id ?? null} onChange={pickSlip} amountDue={amountDue} />;

  // ConfirmDialog-driven actions: every one is a financial write that cannot be undone, so each asks first (the
  // sanctioned exception to undo-over-confirm).
  function confirmConfig(a) {
    switch (a.action) {
      case 'DEPOSIT_PAID':
        return {
          title: depositLabel, confirmLabel: depositLabel,
          // Design m-deposit-confirm: a matched Express receipt confirms the deposit by itself.
          text: `ยืนยันว่าได้รับเงิน${fullPay ? 'เต็มจำนวน' : 'มัดจำ'}ของงาน ${deal.code} แล้ว? ${expressUploadEnabled ? 'จะยืนยันเองเมื่อจับคู่รายการจาก Express ได้ ใช้ปุ่มนี้เฉพาะเมื่อรับเงินนอก Express — ' : ''}แก้ยอดภายหลังได้จนกว่าจะออกใบแจ้งหนี้ส่วนที่เหลือ`,
          call: (options) => {
            // Always sent: with a notice, one changed since this page loaded is refused, not confirmed at a total
            // nobody saw; with no notice the amount typed here is the deposit.
            const body = { slipId: slip?.id, amount: received };
            return api.finance.confirmDepositPaid(deal.id, options ?? {}, body);
          },
          run: { usedSlipId: slip?.id },
          // A slip that disagrees with the notice (a full-price slip on a 50% notice) must not be confirmed unseen.
          extra: slipVsReceived(slip, received, receivedValid),
          field: receivedField(slip && noticeTotal != null
            && Math.abs(Number(slip.amount) - Number(noticeTotal)) > 1
            ? <span className="text-warning-dark font-bold">ยอดในสลิป {money(slip.amount)} ไม่ตรงกับยอดในใบแจ้ง {money(noticeTotal)} ตรวจยอดที่รับจริงก่อนยืนยัน</span>
            : noticeTotal != null ? `ยอดในใบแจ้ง ${money(noticeTotal)} แก้ได้ถ้าลูกค้าโอนไม่ตรงยอด` : undefined),
        };
      case 'EDIT_DEPOSIT_AMOUNT':
        return {
          title: 'ปรับยอดรับเงิน', confirmLabel: removingSplit ? 'ยกเลิกการแบ่งยอด' : splitting ? 'บันทึกการแบ่งยอด' : 'บันทึกยอดใหม่',
          text: `แก้ยอดเงินมัดจำที่ยืนยันรับแล้วของงาน ${deal.code} ${splitting ? '' : 'ยอดค้างชำระจะคำนวณใหม่ตามยอดนี้ '}ระบบเก็บประวัติการแก้ไว้`,
          call: () => api.finance.editDepositAmount(deal.id, splitting
            ? { amount: received, splitRemainder: true, invoiceDeliveryRequestId: goodsAmount > 0 ? pickedInvoice?.deliveryRequestId ?? null : null, reason: splitReason.trim() }
            : { amount: received }),
          field: receivedField(confirmedDeposit ? (
            <>
              {`ยอดเดิม ${money(confirmedDeposit.amount)}${noticeTotal != null ? ` · ยอดในใบแจ้ง ${money(noticeTotal)}` : ''}`}
              {splitReceipt ? <span className="block">{`แบ่งไว้แล้ว: ค่าสินค้า ${baht(oldGoods)} บาท`}</span> : null}
            </>
          ) : undefined,
            'ยอดมัดจำที่รับจริง (บาท)'),
          after: splitBlock,
          blocked: splitting && !splitReason.trim(),
          run: splitting ? { done: removingSplit ? 'ยกเลิกการแบ่งยอดแล้ว' : 'บันทึกการแบ่งยอดแล้ว', refetchOnConflict: true } : undefined,
        };
      case 'FINAL_PAYMENT':
        return {
          title: 'ยืนยันรับชำระส่วนที่เหลือ', confirmLabel: 'ยืนยันรับชำระส่วนที่เหลือ',
          text: `ยืนยันว่าได้รับเงินส่วนที่เหลือของงาน ${deal.code} ครบแล้ว? ยอดคงค้างปัจจุบัน ${money(deal.money.amountOutstanding)}`,
          extra: slipVsReceived(slip, round2(Number(deal.money.amountOutstanding)), true),
          call: (options) => api.finance.confirmFinalPayment(deal.id, options ?? {}, { slipId: slip?.id }),
          // With nothing left to receive the server uses no slip.
          run: { usedSlipId: needsSlip ? slip?.id : undefined },
        };
      case 'CONFIRM_CLOSE':
        return {
          title: 'ยืนยันพร้อมปิดงาน', confirmLabel: 'ยืนยันพร้อมปิดงาน',
          text: `ยืนยันว่างาน ${deal.code} ชำระครบและส่งมอบครบแล้ว? หลังยืนยัน ระบบจะรอการตรวจสอบปิดงาน`,
          call: () => api.finance.confirmCloseReady(deal.id),
        };
      case 'ADVANCE_STAGE':
        return {
          title: 'เลื่อนสถานะงาน', confirmLabel: actionLabel(a),
          text: `เลื่อนงาน ${deal.code} ไปขั้น ${dealStageLabel(a.targetStage).label}`,
          call: () => api.finance.updateStage(deal.id, { stage: a.targetStage }),
        };
      default:
        return null;
    }
  }

  const activeAction = flow?.action;
  const confirm = activeAction ? confirmConfig(activeAction) : null;
  // Design m-payment: the open notice/invoice's outstanding amount and kind (paymentPrefill's header has the rule).
  const recordPaymentPrefill = paymentPrefill(deal);

  const openWithSlip = (picked, action) => {
    startAction(action);
    setSlip(picked);
    if (action.action === 'DEPOSIT_PAID') setReceivedAmount(Number(picked.amount).toFixed(2));
  };

  const modals = (
    <>
      {slipParam ? <OpenSlipOnce ticketId={deal.id} slipId={slipParam} actions={offered} outstanding={deal.money.amountOutstanding} onOpen={openWithSlip} /> : null}
      {confirm ? (
        <ConfirmDialog
          open
          title={confirm.title}
          confirmLabel={confirm.confirmLabel}
          busy={busy}
          message={(
            <>
              <p className="m-0 text-text-secondary leading-normal">{confirm.text}</p>
              {needsSlip ? <div className="mt-3">{slipPicker(activeAction.action === 'DEPOSIT_PAID' ? noticeTotal : deal.money.amountOutstanding)}</div> : null}
              {confirm.extra ? <div className="mt-3">{confirm.extra}</div> : null}
              {confirm.field ? <div className="mt-3">{confirm.field}</div> : null}
              {confirm.after ? <div className="mt-3">{confirm.after}</div> : null}
              {flowError ? (
                <p role="alert" className="m-0 mt-3 flex items-start gap-2 text-sm font-bold text-danger">
                  <Icon name="triangleAlert" size={16} className="mt-0.5 shrink-0" />
                  <span>{flowError}</span>
                </p>
              ) : null}
              {flowError && confirm.after ? <p className="m-0 mt-1 text-sm text-text-muted">ยังไม่ได้บันทึก ข้อมูลที่กรอกยังอยู่ครบ</p> : null}
            </>
          )}
          confirmDisabled={(Boolean(confirm.field) && !receivedValid) || (needsSlip && !slip) || Boolean(confirm.blocked)}
          onConfirm={() => run(confirm.call, confirm.run)}
          onCancel={() => setFlow(null)}
        />
      ) : null}

      {activeAction?.action === 'RECORD_PAYMENT' ? (
        <RecordPaymentModal
          prefill={recordPaymentPrefill} expressUploadEnabled={expressUploadEnabled} busy={busy} error={flowError}
          slip={slip} slipPicker={slipPicker(recordPaymentPrefill.amount)} noDeposit={hasNoDeposit(deal.money)}
          // body.slipId is absent for an ADJUSTMENT, which takes money out and uses no slip.
          onSubmit={(body) => run((options) => api.finance.recordPayment(deal.id, options ? { ...body, ...options } : body),
            { usedSlipId: body.slipId })}
          onClose={() => setFlow(null)}
        />
      ) : null}
      {/* Rendered AFTER the payment modal on purpose: both are fixed z-50 overlays, so the later one paints on top. Before
          the warning sat above this modal in the source, which hid it (and its บันทึกต่อ button) behind the form. */}
      {reversing ? (
        <ReversePaymentModal
          deal={deal}
          receipt={reversing}
          user={user}
          onClose={() => setReversing(null)}
          onDone={(updated) => {
            applyDeal(updated);
            setReversing(null);
            showToast?.('success', 'ยกเลิกการรับเงินแล้ว');
          }}
        />
      ) : null}
      {possibleDuplicate ? (
        <ConfirmDialog
          open
          title="อาจซ้ำกับรายการที่อัปโหลดแล้ว"
          confirmLabel="เป็นคนละรายการ บันทึกต่อ"
          cancelLabel="ไม่บันทึก"
          busy={busy}
          message={(
            <p className="m-0 text-text-secondary leading-normal">
              {'อาจซ้ำกับ ' + possibleDuplicate.expressDocNo + ' ที่อัปโหลดแล้ว — ยอดเท่ากันและวันที่ใกล้กันบนงานนี้ บันทึกต่อเฉพาะเมื่อเป็นเงินคนละรายการ'}
            </p>
          )}
          onConfirm={() => actionMutation.mutate({ call: possibleDuplicate.call, usedSlipId: possibleDuplicate.usedSlipId, options: { confirmPossibleDuplicate: true } })}
          onCancel={() => { setPossibleDuplicate(null); setFlow(null); }}
        />
      ) : null}

      {activeAction?.action === 'REVOKE_CLOSE_CONFIRM' ? (
        <RevokeCloseModal
          deal={deal} busy={busy} error={flowError}
          onSubmit={(body) => run(() => api.finance.revokeCloseConfirmation(deal.id, body))}
          onClose={() => setFlow(null)}
        />
      ) : null}
      {activeAction?.action === 'UPDATE_STAGE' ? (
        <StageModal
          // Catalog not loaded yet: list both and let the server refuse a backward move (409).
          options={MONEY_STAGE_OPTIONS.filter((code) => !catalog?.stages || stageIndexIn(catalog, code) > stageIndexIn(catalog, deal.salesStage)).map((code) => ({ value: code, label: `${findStage(catalog, code)?.businessCode ?? ''} ${dealStageLabel(code).label}`.trim() }))}
          busy={busy} error={flowError}
          onSubmit={(body) => run(() => api.finance.updateStage(deal.id, body))}
          onClose={() => setFlow(null)}
        />
      ) : null}
    </>
  );

  const switcher = (
      <OrderSwitcher
        orders={ordersQuery.data?.orders}
        currentId={id}
        hrefFor={(order) => `/finance/deals/${order.ticketId}`}
      />
  );
  const invoiceBlock = (
    <>
      {downloadError ? (
        <p role="alert" className="m-0 flex items-start gap-2 text-sm font-bold text-danger">
          <Icon name="triangleAlert" size={16} className="mt-0.5 shrink-0" />
          <span>{downloadError}</span>
        </p>
      ) : null}
      {activeAction?.action === 'RECORD_INVOICE' && invoiceForm ? (
        <section aria-labelledby="fin-invoice-title" className="grid gap-4 rounded-md border-2 border-primary bg-surface p-5 mobile:p-4">
          <div className="grid gap-1">
            <h2 id="fin-invoice-title" className="m-0 text-lg font-extrabold text-text">บันทึกใบกำกับภาษี</h2>
            <p className="m-0 text-sm text-text-muted">กรอกข้อมูลเอกสาร แล้วตามด้วยยอดและรายการหัก ระบบจะสร้างคำขอค่าคอมมิชชันจากใบกำกับนี้</p>
          </div>
          {flowError ? (
            <p role="alert" className="m-0 flex items-start gap-2 text-sm font-bold text-danger">
              <Icon name="triangleAlert" size={16} className="mt-0.5 shrink-0" />
              <span>{flowError}</span>
            </p>
          ) : null}
          <InvoiceFromDealForm
            form={invoiceForm}
            onChange={(field, value) => setInvoiceForm((current) => ({ ...current, [field]: value }))}
            onSubmit={(event) => {
              event.preventDefault();
              if (!invoiceMutation.isPending) invoiceMutation.mutate({ ticketId: deal.id, form: invoiceForm });
            }}
            saving={invoiceMutation.isPending}
            fileInputKey={invoiceFileKey}
            fileInputId="fin-invoice-file"
            submitLabel="บันทึกใบกำกับ"
            onCancel={() => { setFlow(null); setInvoiceForm(null); setFlowError(''); }}
          />
        </section>
      ) : null}
    </>
  );
  const rounds = (
    <>
      {/* ส่งของ: the order's delivery rounds. Account sees them (view only); an account person who holds the invoice-issuer
          grant also gets the tax-invoice step here, where the bell notice lands. Nothing for an order with no rounds. */}
      <DeliveryRoundsPanel ticketId={deal.id} dealless quiet />
    </>
  );
  const documentNames = deal.documentNames ?? [];
  const slipBlock = <TicketSlips ticketId={deal.id} ticketCode={deal.code} user={user} amountDue={deal.money.amountOutstanding} receipts={deal.money.payments} />;
  const creditBlock = <CreditNotes key={deal.id} ticketId={deal.id} user={user} />;
  const express = <ExpressDocuments deal={deal} onError={setDownloadError} />;
  const receipts = <ReceiptsPanel money={deal.money} onReverse={deal.money.canReversePayments ? setReversing : null} />;
  const extras = <>{switcher}{invoiceBlock}{receipts}{slipBlock}{creditBlock}{express}{rounds}</>;

  if (isMobile) {
    return (
      <PhoneStack>
        <PhoneHeader
          title={<span className="font-mono">{deal.code}</span>}
          back={backFor(user)}
          action={overflowItems.length ? <OverflowMenu items={overflowItems} label="เมนูอื่น ๆ" sheetTitle="เมนูอื่น ๆ" triggerClassName="border-0 bg-transparent text-primary" /> : null}
        />
        <PhoneDealHero deal={deal} />
        {invoiceBlock}
        <PhoneMoneyBand deal={deal} />
        {documentNames.length ? (
          <PhoneSection title="ชื่อบนเอกสาร">
            <PhoneCard className={PHONE_PAD}><DocumentNames names={documentNames} /></PhoneCard>
          </PhoneSection>
        ) : null}
        <PhoneSteps deal={deal} waiting={Boolean(primary)} />
        {receipts}
        {slipBlock}
        {creditBlock}
        {express}
        {switcher}
        {rounds}
        <CommentsSection deal={deal} onPosted={applyDeal} canPost={['account', 'ceo'].includes(user?.role)} />
        <details className="group grid gap-2">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between rounded-md border border-border bg-surface px-4 text-phone-md font-bold text-text">
            เอกสารและรายละเอียดงาน
            <Icon name="chevronDown" size={18} className="text-text-muted group-open:rotate-180" />
          </summary>
          <MilestoneSections deal={deal} onError={setDownloadError} />
        </details>
        {primary || revoke ? (
          <PhoneActionBar>
            {shortSlipHint ? <p className="m-0 text-sm text-text-secondary">{shortSlipHint}</p> : null}
            {primary ? <Button type="button" className={PHONE_BTN} onClick={() => startAction(primary)}>{actionLabel(primary)}</Button> : null}
            {revoke ? <Button type="button" variant="text" className="min-h-11 !w-auto self-center text-danger-dark" onClick={() => startAction(revoke)}>{actionLabel(revoke)}</Button> : null}
          </PhoneActionBar>
        ) : null}
        {modals}
      </PhoneStack>
    );
  }

  return (
    <div className="grid w-full min-w-0 max-w-[1200px] items-start gap-x-6 gap-y-4 grid-cols-[minmax(17rem,21rem)_minmax(0,1fr)] nav-drawer:grid-cols-[minmax(0,1fr)]">
      {/* Sticky identity + money pane: the figures and the primary action stay in view while the five milestones
       * scroll past. Below the nav-drawer breakpoint it is an ordinary first block. */}
      <aside className="grid min-w-0 gap-4 self-start rounded-md border border-border bg-surface p-5 sticky top-4 nav-drawer:static mobile:p-4">
        <header className="grid gap-2">
          <BackLink to={backFor(user).to}>{backFor(user).label}</BackLink>
          <div className="grid min-w-0 gap-1.5">
            <h1 className="m-0 min-w-0 text-xl font-extrabold leading-snug text-text [overflow-wrap:anywhere]">
              <span className="tabular-nums">{deal.code}</span>{' '}<span className="font-bold">{deal.title}</span>
            </h1>
            <p className="m-0 grid min-w-0 gap-0.5 text-sm text-text-muted [overflow-wrap:anywhere]">
              {[deal.customerName, deal.projectName].filter(Boolean).map((part, i) => (
                <span key={i} className="min-w-0">{part}</span>
              ))}
            </p>
            <p className="m-0 text-sm font-bold text-text-secondary">
              {stageCode ? `${stageCode} · ` : ''}{stageText}
            </p>
          </div>
        </header>

        <MoneyBand deal={deal} />

        {primary || overflowItems.length ? (
          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
            {shortSlipHint ? <p className="m-0 basis-full text-sm text-text-secondary">{shortSlipHint}</p> : null}
            {primary ? (
              <Button type="button" className="min-w-0 flex-1 whitespace-nowrap pointer-coarse:min-h-11" onClick={() => startAction(primary)}>
                {actionLabel(primary)}
              </Button>
            ) : null}
            {overflowItems.length ? <OverflowMenu items={overflowItems} /> : null}
          </div>
        ) : null}

        {documentNames.length ? (
          <div className="grid gap-2 border-t border-border pt-4">
            <h2 className="m-0 text-sm font-bold text-text">ชื่อบนเอกสาร</h2>
            {/* its own scroll: a job with many documents must not push the sticky card past the screen */}
            <DocumentNames names={documentNames} className="max-h-[max(7rem,calc(100vh-42rem))] overflow-y-auto nav-drawer:max-h-none" />
          </div>
        ) : null}
      </aside>

      <div className="grid min-w-0 gap-4">
      {extras}
      <MilestoneSections deal={deal} onError={setDownloadError} />

      <CommentsSection deal={deal} onPosted={applyDeal} canPost={['account', 'ceo'].includes(user?.role)} />
      </div>

      {modals}
    </div>
  );
}
