import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Modal } from '../../components/common/Modal.jsx';
import { Button } from '../../components/common/Button.jsx';
import { FormField } from '../../components/common/FormField.jsx';
import { formatMoney } from './specialMoneyRules.js';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { PHONE_PAD, PhoneCallout, PhoneCard, PhoneKv } from '../../components/common/phone.jsx';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';

const MAX_APPROVED_AMOUNT = 9999999999.99; // special_money_request.approved_amount is NUMERIC(12,2) (V66__special_money_request_schema.sql) -- 10 integer
// digits + 2 decimal places is the largest value Postgres (and therefore the Java BigDecimal column) can
// actually store.

/** Lets the CEO adjust welfare approval amounts or explain ceiling overrides, with fresh previews and inline
 * server errors. */
export function ApproveSpecialMoneyDialog({
  open,
  request,
  typeLabel,
  busy = false,
  onConfirm,
  onCancel,
}) {
  const isPhone = useIsMobile();
  const [amountInput, setAmountInput] = useState('');
  const [reason, setReason] = useState('');
  const [localError, setLocalError] = useState(null);
  const amountRef = useRef(null);
  const queryClient = useQueryClient();

  const previewQuery = useQuery({
    queryKey: queryKeys.specialMoneyApprovalPreview(request?.id),
    queryFn: () => api.specialMoney.approvalPreview(request.id).then((response) => response.preview),
    enabled: open && request?.id != null,
    retry: false,
    // See this component's Javadoc "Staleness" section: the app-wide default is wrong for this query specifically
    // -- an approve/reject/cancel/create elsewhere changes the ceiling this ID would now compute to, and 30s of a
    // stale cached figure is long enough for a CEO to act on it.
    staleTime: 0,
    refetchOnMount: 'always',
  });

  // Clears THIS request's cached preview the moment the dialog closes -- an effect CLEANUP, not a render-time
  // check, so a later reopen for the SAME id always finds an empty cache rather than a leftover figure that
  // could flash before the fresh fetch above resolves.
  useEffect(() => {
    const idToClear = request?.id;
    return () => {
      if (idToClear != null) {
        queryClient.removeQueries({ queryKey: queryKeys.specialMoneyApprovalPreview(idToClear), exact: true });
      }
    };
  }, [open, request?.id, queryClient]);

  // Trusted ONLY when the preview's most recent fetch actually SUCCEEDED. `status === 'success'`, not merely
  // "data is present", excludes that.
  const previewIsFresh = previewQuery.status === 'success';
  // `eligibleAmount` is only ever a genuine ceiling when the preview is fresh AND the value itself is a finite
  // number -- the mock's deliberate `eligibleAmount: null` collapses to the same "nothing to show" state here,
  // per this dialog's contract above.
  const eligibleAmount = previewIsFresh
    && typeof previewQuery.data?.eligibleAmount === 'number'
    && Number.isFinite(previewQuery.data.eligibleAmount)
    ? previewQuery.data.eligibleAmount
    : null;
  const hasCeiling = eligibleAmount != null;
  // A ceiling of exactly ฿0 means there is no remaining allowance at all -- the "ใช้ยอดเพดาน" shortcut would
  // fill in an amount `amountIsPositiveFinite` rejects anyway, so it is hidden rather than offered, and the
  // warning below is worded for "no budget left" rather than "here is the lower number to use".
  const ceilingIsExhausted = hasCeiling && eligibleAmount <= 0;
  // Closes the gap `busy` (the caller's `isPending`) leaves open: that flag only flips a render AFTER
  // `onConfirm` is first awaited, so a second and third click landing before that re-render each fired their own
  // `approve` call (proven: 3 rapid clicks -> 3 calls).
  const submittingRef = useRef(false);

  // Fields (and any leftover error from a previous request's failed attempt) reset whenever the dialog opens for
  // a -- possibly different -- request.
  useEffect(() => {
    if (!open) return;
    setAmountInput(request?.requestedAmount != null ? String(request.requestedAmount) : '');
    setReason('');
    setLocalError(null);
    submittingRef.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, request?.id]);

  if (!open || !request) return null;

  const trimmedAmount = amountInput.trim();
  const amountNumber = Number(trimmedAmount);
  const amountIsPositiveFinite = trimmedAmount !== '' && Number.isFinite(amountNumber) && amountNumber > 0;
  // Checked against the raw STRING, not the parsed number: `Number('1960.004')` is a finite, positive float and
  // would otherwise pass silently, then get sent to a BigDecimal(12,2) column that only keeps 2 of those places.
  const hasTooManyDecimals = /\.\d{3,}/.test(trimmedAmount);
  const exceedsMax = amountIsPositiveFinite && amountNumber > MAX_APPROVED_AMOUNT;
  const amountValid = amountIsPositiveFinite && !hasTooManyDecimals && !exceedsMax;
  const amountErrorMessage = amountValid ? null
    : !amountIsPositiveFinite ? 'กรุณาระบุจำนวนเงินให้มากกว่า 0'
      : hasTooManyDecimals ? 'ระบุทศนิยมได้ไม่เกิน 2 ตำแหน่ง'
        : 'จำนวนเงินเกินขีดจำกัดที่ระบบรองรับ';

  // Static: what the EMPLOYEE originally asked for versus the ceiling -- independent of whatever the CEO has
  // typed into the amount field right now. Drives the persistent over-ceiling warning and its "ใช้ยอดเพดาน"
  // shortcut.
  const requestedExceedsCeiling = hasCeiling && Number(request.requestedAmount) > eligibleAmount;
  // Dynamic: what is CURRENTLY typed versus the ceiling -- mirrors the exact comparison
  // `SpecialMoneyService#ceoApproveFrom` makes (`approvedAmount.compareTo(eligibleAmount) > 0`) client-side, so
  // the CEO is not let through a form the server will 400.
  const enteredExceedsCeiling = hasCeiling && amountIsPositiveFinite && amountNumber > eligibleAmount;
  const reasonBlank = reason.trim() === '';
  const reasonRequiredForCeiling = enteredExceedsCeiling && reasonBlank;
  const confirmDisabled = busy || !amountValid || reasonRequiredForCeiling;

  function handleAmountChange(event) {
    setAmountInput(event.target.value);
    setLocalError(null);
  }

  function handleUseCeilingAmount() {
    if (!hasCeiling) return;
    setAmountInput(String(eligibleAmount));
    setLocalError(null);
  }

  function handleReasonChange(event) {
    setReason(event.target.value);
    setLocalError(null);
  }

  async function handleConfirm() {
    // `confirmDisabled` alone isn't enough: it reads `busy`, which is the CALLER's mutation `isPending` and only
    // flips true a render AFTER the first click's `await` below actually starts -- so a second and third click
    // landing in that same tick both saw `confirmDisabled` still false and both fired.
    if (confirmDisabled || submittingRef.current) return;
    submittingRef.current = true;
    const trimmedReason = reason.trim();
    try {
      await onConfirm(amountNumber, trimmedReason || null);
    } catch (error) {
      // The request stays open on the entered values -- correcting the amount or adding a reason and retrying is the
      // whole point of this dialog existing; resetting the form here would recreate the exact dead-end this fixes.
      setLocalError(error?.message || 'อนุมัติไม่สำเร็จ');
    } finally {
      submittingRef.current = false;
    }
  }

  return (
    <Modal
      title="ยืนยันการอนุมัติ"
      onClose={busy ? undefined : onCancel}
      initialFocusRef={amountRef}
      footer={(
        <>
          <Button variant="secondary" onClick={onCancel} disabled={busy}>
            ยกเลิก
          </Button>
          <Button variant="primary" onClick={handleConfirm} disabled={confirmDisabled}>
            {busy ? 'กำลังดำเนินการ...' : isPhone && amountValid ? `อนุมัติ ${formatMoney(amountNumber)}` : 'อนุมัติ'}
          </Button>
        </>
      )}
    >
      <div className="grid gap-3.5">
        {isPhone ? (
          <PhoneCard className={PHONE_PAD}>
            <p className="m-0 font-bold">{typeLabel}</p>
            <PhoneKv label="พนักงาน">{request.employeeName || request.employeeCode}</PhoneKv>
            <PhoneKv label="ยอดที่ขอเบิก">{formatMoney(request.requestedAmount)}</PhoneKv>
            {hasCeiling ? <PhoneKv label="เพดานตามระเบียบสำหรับคำขอนี้">{formatMoney(eligibleAmount)}</PhoneKv> : null}
          </PhoneCard>
        ) : (
        <div className="text-sm text-text-secondary">
          <p className="m-0 font-bold text-text">{typeLabel}</p>
          <p className="m-0 mt-0.5">{request.employeeName || request.employeeCode}</p>
          <p className="m-0 mt-0.5">ยอดที่ขอเบิก {formatMoney(request.requestedAmount)}</p>
          {hasCeiling ? (
            <p className="m-0 mt-0.5">เพดานตามระเบียบสำหรับคำขอนี้ {formatMoney(eligibleAmount)}</p>
          ) : null}
        </div>
        )}

        {requestedExceedsCeiling && isPhone ? (
          <PhoneCallout tone="warn" icon="triangleAlert">
            <span role="status">
              <b>{ceilingIsExhausted ? 'ไม่มีวงเงินคงเหลือตามระเบียบ' : 'ยอดที่ขอเบิกเกินเพดาน'}</b>
              {ceilingIsExhausted ? ' — ต้องระบุเหตุผลหากต้องการอนุมัติ' : ` — อนุมัติได้ไม่เกิน ${formatMoney(eligibleAmount)} โดยไม่ต้องระบุเหตุผล`}
            </span>
            {ceilingIsExhausted ? null : (
              <Button type="button" variant="secondary" size="sm" className="mt-2 block" onClick={handleUseCeilingAmount} disabled={busy}>
                ใช้ยอดเพดาน ({formatMoney(eligibleAmount)})
              </Button>
            )}
          </PhoneCallout>
        ) : null}

        {requestedExceedsCeiling && !isPhone ? (
          <div className="rounded-md border border-warning-border bg-warning-bg p-3" role="status">
            <p className="m-0 text-xs font-bold text-warning-dark">
              {ceilingIsExhausted
                ? 'ไม่มีวงเงินคงเหลือตามระเบียบ — ต้องระบุเหตุผลหากต้องการอนุมัติ'
                : `ยอดที่ขอเบิกเกินเพดาน — อนุมัติได้ไม่เกิน ${formatMoney(eligibleAmount)} โดยไม่ต้องระบุเหตุผล`}
            </p>
            {/* No shortcut when there is nothing to shortcut TO: filling in ฿0 (or less) is not a usable approved amount --
             * amountIsPositiveFinite would reject it -- so the button is hidden rather than offered for a ceiling this
             * exhausted. */}
            {ceilingIsExhausted ? null : (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="mt-2"
                onClick={handleUseCeilingAmount}
                disabled={busy}
              >
                ใช้ยอดเพดาน ({formatMoney(eligibleAmount)})
              </Button>
            )}
          </div>
        ) : null}

        <FormField
          label="จำนวนเงินที่อนุมัติ (บาท)"
          htmlFor="approve-special-money-amount"
          required
        >
          {/* Not FormField's own `error` slot: that always renders with role="alert" (see FormField.jsx), which would
           * announce this message to a screen reader on every single keystroke while the CEO is still typing. */}
          <input
            id="approve-special-money-amount"
            ref={amountRef}
            type="number"
            min="0"
            max={MAX_APPROVED_AMOUNT}
            step="0.01"
            value={amountInput}
            onChange={handleAmountChange}
            disabled={busy}
            aria-invalid={amountValid ? undefined : true}
            aria-describedby={amountValid ? undefined : 'approve-special-money-amount-error'}
          />
          {amountErrorMessage ? (
            <p id="approve-special-money-amount-error" className="m-0 text-danger text-xs font-bold">
              {amountErrorMessage}
            </p>
          ) : null}
        </FormField>

        <FormField
          label="เหตุผลในการอนุมัติเกินเพดาน (ถ้ามี)"
          htmlFor="approve-special-money-reason"
          hint="ต้องระบุเหตุผลหากจำนวนเงินที่อนุมัติเกินกว่าที่ระเบียบกำหนดสำหรับคำขอนี้ — หากไม่ระบุ ระบบจะปฏิเสธการอนุมัติ"
        >
          <textarea
            id="approve-special-money-reason"
            rows={3}
            maxLength={2000}
            value={reason}
            onChange={handleReasonChange}
            disabled={busy}
            aria-invalid={reasonRequiredForCeiling ? true : undefined}
            aria-describedby={reasonRequiredForCeiling ? 'approve-special-money-reason-required' : undefined}
          />
          {/* Mirrors the amount field's own pattern above: aria-describedby, not FormField's role="alert" error slot, so
           * this is not announced on every keystroke while the CEO is still typing a reason. */}
          {reasonRequiredForCeiling ? (
            <p id="approve-special-money-reason-required" className="m-0 text-danger text-xs font-bold">
              ต้องระบุเหตุผลเมื่อจำนวนเงินที่อนุมัติเกินเพดานตามระเบียบ
            </p>
          ) : null}
        </FormField>

        {localError ? (
          <div className="rounded-md border border-danger-border bg-danger-bg p-3" role="alert">
            <p className="m-0 text-sm font-bold text-danger">{localError}</p>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
